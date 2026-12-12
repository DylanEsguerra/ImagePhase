"""Prepare artwork, render seeded Ising runs, and build the static gallery."""

import argparse
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

import imageio_ffmpeg
from jinja2 import Environment, FileSystemLoader, select_autoescape
import numpy as np
from PIL import Image, ImageFilter, ImageOps

from ising import IsingSimulation


ROOT = Path(__file__).resolve().parent
PAPER = 239
INK_RGB = (34, 33, 31)
PAPER_RGB = (239, 235, 225)
FPS = 18
MOTION_FRAMES = 126
HOLD_FRAMES = 24


def prepare_artwork(portrait, size):
    with Image.open(ROOT / portrait["source"]) as source:
        oriented = ImageOps.exif_transpose(source)
        if portrait.get("rotation"):
            oriented = oriented.rotate(portrait["rotation"], expand=True)
        box = tuple(round(value * limit) for value, limit in zip(portrait["crop"], oriented.size * 2))
        gray = oriented.crop(box).convert("L")

    # Estimate the paper lighting at low resolution, leaving texture at the scale of ink strokes.
    sample = ImageOps.contain(gray, (80, 80), Image.Resampling.BOX)
    lighting = sample.filter(ImageFilter.MaxFilter(15)).filter(ImageFilter.GaussianBlur(4))
    lighting = np.asarray(lighting.resize(gray.size, Image.Resampling.BILINEAR), dtype=np.float32)
    pixels = np.asarray(gray, dtype=np.float32)
    correction = np.maximum(lighting, 140)
    normalized = Image.fromarray(np.uint8(np.clip(pixels * PAPER / correction, 0, 255)))
    inset = tuple(round(edge * 0.975) for edge in size)
    scaled = ImageOps.contain(normalized, inset, Image.Resampling.LANCZOS)
    # A fresh canvas deliberately discards all camera metadata.
    drawing = Image.new("L", size, PAPER)
    drawing.paste(scaled, tuple((outer - inner) // 2 for outer, inner in zip(size, scaled.size)))
    return drawing


def write_media(destination, frames, size):
    width, height = size
    filter_chain = f"scale={width * 4}:{height * 4}:flags=neighbor,format=yuv420p"
    command = [
        imageio_ffmpeg.get_ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-y",
        "-f", "rawvideo", "-pixel_format", "rgb24", "-video_size", f"{width}x{height}",
        "-framerate", str(FPS), "-i", "pipe:0", "-an", "-vf", filter_chain,
        "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-movflags", "+faststart",
        destination / "emergence.mp4",
    ]
    palette = np.array([INK_RGB, PAPER_RGB], dtype=np.uint8)
    with subprocess.Popen(command, stdin=subprocess.PIPE) as encoder:
        try:
            for spins in frames:
                frame = palette[(spins > 0).astype(np.uint8)]
                encoder.stdin.write(frame.tobytes())
            for _ in range(HOLD_FRAMES):
                encoder.stdin.write(frame.tobytes())
        finally:
            encoder.stdin.close()
        if encoder.wait():
            raise RuntimeError("FFmpeg could not encode the simulation.")
    poster = Image.fromarray(frame).resize((width * 4, height * 4), Image.Resampling.NEAREST)
    poster.save(destination / "settled.webp", lossless=True)


def render_portrait(portrait, output, args):
    landscape = portrait.get("landscape", False)
    size = (args.height, args.width) if landscape else (args.width, args.height)
    display_size = (1280, 960) if landscape else (960, 1280)
    drawing = prepare_artwork(portrait, display_size)
    threshold = portrait.get("threshold", 160)
    field_image = drawing.resize(size, Image.Resampling.BOX).point(
        [0] * threshold + [255] * (256 - threshold)
    )
    # Ink favors -1 and paper favors +1. The field stays fixed throughout
    # the run. Only the spins evolve, starting from unbiased random noise.
    field = np.where(np.asarray(field_image) > 0, args.field_strength, -args.field_strength)
    simulation = IsingSimulation.random(field, args.temperature, seed=portrait["seed"])
    # One sweep is N proposed flips at N sites sampled with replacement.
    # Give the early, fast changes more screen time by sampling them densely.
    timeline = np.linspace(0, 1, MOTION_FRAMES) ** 2.4
    checkpoints = np.rint(timeline * args.sweeps * field.size).astype(int)
    settings = {
        "width": size[0], "height": size[1], "temperature": args.temperature,
        "field_strength": args.field_strength, "sweeps": args.sweeps,
        "seed": portrait["seed"], "threshold": threshold, "fps": FPS,
        "hold_frames": HOLD_FRAMES, "frame_attempts": checkpoints.tolist(),
    }
    assets = output / "assets" / portrait["slug"]
    assets.mkdir(parents=True, exist_ok=True)
    scratch = ROOT / ".build" / "rasters" / portrait["slug"]
    scratch.mkdir(parents=True, exist_ok=True)
    drawing.save(scratch / "drawing.png")
    field_image.save(scratch / "field.png")

    with TemporaryDirectory(dir=assets.parent) as directory:
        staged = Path(directory)
        drawing.save(staged / "drawing.webp", quality=89, method=6)
        drawing.resize(tuple(edge // 2 for edge in display_size), Image.Resampling.LANCZOS).save(
            staged / "drawing-small.webp", quality=85, method=6
        )
        write_media(staged, simulation.frames(checkpoints), size)
        (staged / "run.json").write_text(json.dumps(settings, indent=2) + "\n", encoding="utf-8")
        for artifact in staged.iterdir():
            artifact.replace(assets / artifact.name)

    alignment = np.mean(simulation.snapshot() == np.where(np.asarray(field_image) > 0, 1, -1))
    print(f"{portrait['name']}: {size[0]} × {size[1]}, {alignment:.1%} final field agreement", flush=True)


def build_site(output, portraits):
    environment = Environment(
        loader=FileSystemLoader(ROOT / "gallery_templates"),
        autoescape=select_autoescape(),
        trim_blocks=True,
        lstrip_blocks=True,
    )
    for portrait in portraits:
        settings_file = output / "assets" / portrait["slug"] / "run.json"
        if not settings_file.is_file():
            raise FileNotFoundError(f"Render {portrait['slug']} before building the gallery.")
        portrait["run"] = json.loads(settings_file.read_text(encoding="utf-8"))
    index = environment.get_template("index.html")
    (output / "index.html").write_text(index.render(root="./", portraits=portraits), encoding="utf-8")
    detail = environment.get_template("portrait.html")
    for i, portrait in enumerate(portraits):
        destination = output / "portraits" / portrait["slug"]
        destination.mkdir(parents=True, exist_ok=True)
        page = detail.render(
            root="../../", portrait=portrait,
            previous=portraits[i - 1] if i else None,
            following=portraits[i + 1] if i + 1 < len(portraits) else None,
        )
        (destination / "index.html").write_text(page, encoding="utf-8")
    (output / ".nojekyll").touch()
    (output / "gallery.css").write_bytes((ROOT / "gallery_templates" / "gallery.css").read_bytes())


def main():
    portraits = json.loads((ROOT / "portraits.json").read_text(encoding="utf-8"))
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("portraits", nargs="*", metavar="SLUG", help="Defaults to the whole collection.")
    parser.add_argument("--output", type=Path, default=ROOT / "docs")
    parser.add_argument("--width", type=int, default=240)
    parser.add_argument("--height", type=int, default=320)
    parser.add_argument("--temperature", type=float, default=1.35)
    parser.add_argument("--field-strength", type=float, default=2.2)
    parser.add_argument("--sweeps", type=int, default=18)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--media-only", action="store_true")
    mode.add_argument("--site-only", action="store_true")
    args = parser.parse_args()
    if min(args.width, args.height) < 2 or args.sweeps < 1:
        parser.error("Lattice dimensions must be at least 2 and sweep count must be positive.")
    if not np.isfinite(args.temperature) or args.temperature < 0:
        parser.error("Temperature must be finite and nonnegative.")
    if not np.isfinite(args.field_strength) or args.field_strength <= 0:
        parser.error("Field strength must be finite and positive.")
    if args.portraits:
        by_slug = {portrait["slug"]: portrait for portrait in portraits}
        unknown = set(args.portraits) - by_slug.keys()
        if unknown:
            parser.error(f"Unknown portrait: {', '.join(sorted(unknown))}")
        selected = [by_slug[slug] for slug in args.portraits]
    else:
        selected = portraits
    if not args.site_only:
        for portrait in selected:
            render_portrait(portrait, args.output, args)
    if not args.media_only:
        build_site(args.output, portraits)


if __name__ == "__main__":
    main()
