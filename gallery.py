"""Prepare artwork, render seeded Ising runs, and build the static gallery."""

import argparse
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory

from jinja2 import Environment, FileSystemLoader, select_autoescape
import numpy as np
from PIL import Image, ImageFilter, ImageOps

from ising import IsingSimulation


ROOT = Path(__file__).resolve().parent
PAPER = 239
INK_RGB = (34, 33, 31)
PAPER_RGB = (239, 235, 225)
MOTION_FRAMES = 126
HOLD_FRAMES = 24
LIVE_SIZE = (240, 320)
LIVE_COUPLING = 1.5
LIVE_TEMPERATURE = 3.4
LIVE_SEED = 42
LIVE_WARMUP_SWEEPS = 500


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
    inset = tuple(round(edge * portrait.get("inset", 0.975)) for edge in size)
    scaled = ImageOps.contain(normalized, inset, Image.Resampling.LANCZOS)
    # A fresh canvas deliberately discards all camera metadata.
    drawing = Image.new("L", size, PAPER)
    drawing.paste(scaled, tuple((outer - inner) // 2 for outer, inner in zip(size, scaled.size)))
    return drawing


def write_media(destination, frames, size, fps, encoder_path):
    width, height = size
    filter_chain = f"scale={width * 4}:{height * 4}:flags=neighbor,format=yuv420p"
    command = [
        encoder_path, "-hide_banner", "-loglevel", "error", "-y",
        "-f", "rawvideo", "-pixel_format", "rgb24", "-video_size", f"{width}x{height}",
        "-framerate", str(fps), "-i", "pipe:0", "-an", "-vf", filter_chain,
        "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-movflags", "+faststart",
        destination / "emergence.mp4",
    ]
    palette = np.array([INK_RGB, PAPER_RGB], dtype=np.uint8)
    with subprocess.Popen(command, stdin=subprocess.PIPE) as encoder:
        try:
            for index, spins in enumerate(frames):
                frame = palette[(spins > 0).astype(np.uint8)]
                if index == 0:
                    initial_frame = frame
                encoder.stdin.write(frame.tobytes())
            for _ in range(HOLD_FRAMES):
                encoder.stdin.write(frame.tobytes())
        finally:
            encoder.stdin.close()
        if encoder.wait():
            raise RuntimeError("FFmpeg could not encode the simulation.")
    # The poster is the exact first spin configuration, before any flips.
    poster = Image.fromarray(initial_frame).resize((width * 4, height * 4), Image.Resampling.NEAREST)
    poster.save(destination / "initial.webp", lossless=True)


def rasterize_field(drawing, size, threshold):
    return drawing.resize(size, Image.Resampling.BOX).point(
        [0] * threshold + [255] * (256 - threshold)
    )


def portrait_size(portrait, size):
    width, height = size
    size = (width, max(2, round(height * portrait.get("height_scale", 1))))
    return size[::-1] if portrait.get("landscape") else size


def live_opening_name(portrait):
    if portrait.get("height_scale", 1) != 1:
        width, height = portrait_size(portrait, LIVE_SIZE)
        return f"live-opening-{width}x{height}"
    return "live-opening-wide" if portrait.get("landscape") else "live-opening"


def warm_opening(size):
    width, height = size
    simulation = IsingSimulation.random(
        np.zeros((height, width)), LIVE_TEMPERATURE, seed=LIVE_SEED, coupling=LIVE_COUPLING
    )
    simulation.advance(LIVE_WARMUP_SWEEPS * width * height)
    return (simulation.snapshot() > 0).astype(np.uint8)


def build_live_assets(output, portraits):
    assets = output / "assets"
    assets.mkdir(parents=True, exist_ok=True)
    palette = np.array([INK_RGB, PAPER_RGB], dtype=np.uint8)
    openings = {}
    written = set()
    for portrait in portraits:
        size = portrait_size(portrait, LIVE_SIZE)
        name = live_opening_name(portrait)
        if name not in written:
            # Transpose the standard opening for wide drawings, preserving the
            # wrapped neighbor relationships. Other sizes get a matching lattice.
            transposed = name == "live-opening-wide"
            warm_size = LIVE_SIZE if transposed else size
            if warm_size not in openings:
                openings[warm_size] = warm_opening(warm_size)
            opening = openings[warm_size].T if transposed else openings[warm_size]
            (assets / f"{name}.bin").write_bytes(opening.tobytes())
            Image.fromarray(palette[opening]).save(assets / f"{name}.webp", lossless=True)
            written.add(name)
        drawing = prepare_artwork(portrait, portrait_size(portrait, (960, 1280)))
        field = rasterize_field(drawing, size, portrait.get("threshold", 160))
        destination = assets / portrait["slug"]
        destination.mkdir(parents=True, exist_ok=True)
        (destination / "live-field.bin").write_bytes((np.asarray(field) > 0).astype(np.uint8).tobytes())


def render_portrait(portrait, output, args, encoder_path):
    size = portrait_size(portrait, (args.width, args.height))
    display_size = portrait_size(portrait, (960, 1280))
    drawing = prepare_artwork(portrait, display_size)
    threshold = portrait.get("threshold", 160)
    field_image = rasterize_field(drawing, size, threshold)
    # Ink favors -1 and paper favors +1. The field stays fixed throughout
    # the run. Only the spins evolve, starting from unbiased random noise.
    field = np.where(np.asarray(field_image) > 0, args.field_strength, -args.field_strength)
    simulation = IsingSimulation.random(field, args.temperature, seed=args.seed, coupling=args.coupling)
    # One sweep is N proposed flips at N sites sampled with replacement.
    # Give the early, fast changes more screen time by sampling them densely.
    timeline = np.linspace(0, 1, MOTION_FRAMES) ** args.timeline_power
    checkpoints = np.rint(timeline * args.sweeps * field.size).astype(int)
    settings = {
        "width": size[0], "height": size[1], "temperature": args.temperature,
        "coupling": args.coupling, "field_strength": args.field_strength, "sweeps": args.sweeps,
        "seed": args.seed, "threshold": threshold, "fps": args.fps, "timeline_power": args.timeline_power,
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
        write_media(staged, simulation.frames(checkpoints), size, args.fps, encoder_path)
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
        portrait["drawing_width"], portrait["drawing_height"] = portrait_size(portrait, (960, 1280))
        settings_file = output / "assets" / portrait["slug"] / "run.json"
        if not settings_file.is_file():
            raise FileNotFoundError(f"Render {portrait['slug']} before building the gallery.")
        portrait["run"] = json.loads(settings_file.read_text(encoding="utf-8"))
        opening_name = live_opening_name(portrait)
        if all(path.is_file() for path in (
            output / "assets" / f"{opening_name}.bin",
            output / "assets" / f"{opening_name}.webp",
            settings_file.with_name("live-field.bin"),
        )):
            width, height = portrait_size(portrait, LIVE_SIZE)
            portrait["live"] = {
                "width": width, "height": height, "opening": opening_name, "coupling": LIVE_COUPLING,
                "temperature": LIVE_TEMPERATURE, "seed": LIVE_SEED,
            }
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
    for name in (
        "gallery.css", "live.js", "live-worker.js", "comparison.js", "dynamics.js", "repair.js",
        "logistic-bifurcation.webp", "west-scaling.webp", "west-branching.webp",
    ):
        shutil.copyfile(ROOT / "gallery_templates" / name, output / name)


def main():
    portraits = json.loads((ROOT / "portraits.json").read_text(encoding="utf-8"))
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("portraits", nargs="*", metavar="SLUG", help="Defaults to the whole collection.")
    parser.add_argument("--output", type=Path, default=ROOT / "docs")
    parser.add_argument("--width", type=int, default=240, help="Lattice width for portrait-format drawings.")
    parser.add_argument("--height", type=int, default=320, help="Lattice height for portrait-format drawings.")
    parser.add_argument("--temperature", type=float, default=1.8, help="Thermal randomness in spin flips.")
    parser.add_argument("--coupling", type=float, default=1.5, help="Strength of neighbor interactions (J).")
    parser.add_argument("--field-strength", type=float, default=2.2, help="Magnitude of the drawing's field.")
    parser.add_argument("--sweeps", type=int, default=18, help="Number of proposed flips per site on average.")
    parser.add_argument("--fps", type=int, default=12, help="Frames per second of the exported video.")
    parser.add_argument("--timeline-power", type=float, default=2.4, help="Higher values give early sweeps more screen time.")
    parser.add_argument("--seed", type=int, default=42, help="Random seed for the initial lattice and spin updates.")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--media-only", action="store_true")
    mode.add_argument("--site-only", action="store_true")
    mode.add_argument("--live-assets", action="store_true", help="Rebuild the shared opening and selected live field maps.")
    args = parser.parse_args()
    if min(args.width, args.height) < 2 or args.sweeps < 1:
        parser.error("Lattice dimensions must be at least 2 and sweep count must be positive.")
    for name, value in (
        ("temperature", args.temperature), ("coupling", args.coupling),
        ("field-strength", args.field_strength),
    ):
        if not np.isfinite(value) or value < 0:
            parser.error(f"--{name} must be finite and nonnegative.")
    if args.fps < 1:
        parser.error("--fps must be positive.")
    if not np.isfinite(args.timeline_power) or args.timeline_power <= 0:
        parser.error("--timeline-power must be finite and positive.")
    if args.seed < 0:
        parser.error("--seed must be nonnegative.")
    if args.portraits:
        by_slug = {portrait["slug"]: portrait for portrait in portraits}
        unknown = set(args.portraits) - by_slug.keys()
        if unknown:
            parser.error(f"Unknown portrait: {', '.join(sorted(unknown))}")
        selected = [by_slug[slug] for slug in args.portraits]
    else:
        selected = portraits
    if args.live_assets:
        build_live_assets(args.output, selected)
        return
    if not args.site_only:
        # Use the installed encoder so FFmpeg can receive security updates
        # independently of the Python dependencies.
        encoder_path = shutil.which("ffmpeg")
        if encoder_path is None:
            parser.error("Install a current FFmpeg build with libx264 and add it to PATH.")
        for portrait in selected:
            render_portrait(portrait, args.output, args, encoder_path)
    if not args.media_only:
        if not args.site_only:
            build_live_assets(args.output, selected)
        build_site(args.output, portraits)


if __name__ == "__main__":
    main()
