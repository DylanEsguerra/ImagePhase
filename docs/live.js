export async function readLattice(url, size) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Lattice unavailable (${response.status})`);
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength !== size || new Uint8Array(bytes).some(value => value > 1)) {
    throw new Error("Invalid lattice data");
  }
  return bytes;
}

export function drawLattice(context, pixels, snapshot) {
  for (let site = 0; site < snapshot.length; site++) {
    const offset = 4 * site;
    const paper = snapshot[site] > 0;
    pixels.data[offset] = paper ? 239 : 34;
    pixels.data[offset + 1] = paper ? 235 : 33;
    pixels.data[offset + 2] = paper ? 225 : 31;
    pixels.data[offset + 3] = 255;
  }
  context.putImageData(pixels, 0, 0);
}

async function mount(figure) {
  const screen = figure.querySelector(".live-screen");
  const poster = screen.querySelector("img");
  const canvas = screen.querySelector("canvas");
  const video = figure.querySelector("video");
  const panel = figure.querySelector(".live-panel");
  const fieldButton = panel.querySelector(".field-button");
  const playButton = panel.querySelector(".play-button");
  const resetButton = panel.querySelector(".reset-button");
  const phase = panel.querySelector(".live-phase");
  const strengthLabel = panel.querySelector(".live-strength");
  const inputs = [...panel.querySelectorAll("input")];
  const config = Object.fromEntries(inputs.map(input => [input.name, Number(input.defaultValue)]));
  const { width, height } = canvas;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context || !window.Worker || !window.IntersectionObserver) return;
  const pixels = context.createImageData(width, height);
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let paused = reducedMotion.matches;
  let visible = false;
  let ready = false;
  let enabled = false;
  let worker;

  const send = (type, data) => worker.postMessage({ type, ...data });
  function updatePlayback() {
    playButton.textContent = paused ? "Resume" : "Pause";
    if (ready) send("run", { running: visible && !paused && !document.hidden });
  }

  // Don't simulate when the canvas is offscreen or the tab is hidden.
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    updatePlayback();
  });
  function motionPreferenceChanged(event) {
    if (event.matches) {
      paused = true;
      updatePlayback();
    }
  }
  function fallback() {
    ready = false;
    worker?.terminate();
    observer.disconnect();
    document.removeEventListener("visibilitychange", updatePlayback);
    reducedMotion.removeEventListener("change", motionPreferenceChanged);
    panel.hidden = screen.hidden = true;
    video.hidden = false;
  }

  try {
    worker = new Worker(new URL("live-worker.js", import.meta.url));
    worker.onerror = fallback;
    video.hidden = true;
    screen.hidden = panel.hidden = false;
    const [opening, field] = await Promise.all([
      readLattice(figure.dataset.opening, width * height),
      readLattice(figure.dataset.field, width * height),
    ]);

    worker.onmessage = ({ data }) => {
      const { snapshot, strength, fieldOn, target } = data;
      drawLattice(context, pixels, snapshot);
      const label = fieldOn
        ? (target === 0 ? "Drawing field set to zero" : strength === target ? "Drawing field on" : "Adjusting drawing field")
        : (strength === 0 ? "Press Start to reveal the portrait." : "Releasing drawing field");
      if (phase.textContent !== label) phase.textContent = label;
      strengthLabel.textContent = `Field ${strength.toFixed(2)}`;
      if (!ready) {
        ready = true;
        poster.hidden = true;
        canvas.hidden = false;
        fieldButton.disabled = playButton.disabled = resetButton.disabled = false;
        updatePlayback();
      }
    };
    fieldButton.onclick = () => {
      enabled = !enabled;
      fieldButton.textContent = enabled ? "Stop" : "Start";
      send("field", { enabled });
    };
    playButton.onclick = () => {
      paused = !paused;
      updatePlayback();
    };
    resetButton.onclick = () => {
      enabled = false;
      fieldButton.textContent = "Start";
      send("reset", { seed: config.seed });
    };
    for (const input of inputs) {
      // Keep the last committed value while a numeric edit is in progress.
      input.onchange = () => {
        if (!input.value || !input.validity.valid) input.value = config[input.name];
        config[input.name] = input.valueAsNumber;
        send("settings", { config });
      };
    }
    observer.observe(screen);
    document.addEventListener("visibilitychange", updatePlayback);
    reducedMotion.addEventListener("change", motionPreferenceChanged);
    worker.postMessage({ type: "init", width, height, config, opening, field }, [opening, field]);
  } catch {
    fallback();
  }
}

document.querySelectorAll("[data-live-ising]").forEach(mount);
