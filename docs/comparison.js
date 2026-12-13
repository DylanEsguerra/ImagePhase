import { drawLattice, readLattice } from "./live.js";

const experiments = {
  temperature: [
    ["Lower temperature", 2.8, 1.5, "Lower"],
    ["Near the critical point", 3.4, 1.5, "Near critical"],
    ["Higher temperature", 4.3, 1.5, "Higher"],
  ],
  coupling: [
    ["Stronger coupling", 3.4, 2.2, "Stronger"],
    ["Near the critical point", 3.4, 1.5, "Near critical"],
    ["Weaker coupling", 3.4, 0.8, "Weaker"],
  ],
};

async function mount(comparison) {
  if (!window.Worker || !window.IntersectionObserver) return;
  const figures = [...comparison.querySelectorAll(".comparison-lattice")];
  const viewLabels = [...comparison.querySelectorAll(".comparison-view + label")];
  const controls = comparison.querySelector(".comparison-controls");
  const settings = comparison.querySelector(".comparison-settings");
  const fieldButton = controls.querySelector(".field-button");
  const playButton = controls.querySelector(".play-button");
  const resetButton = controls.querySelector(".reset-button");
  const experiment = controls.querySelector("[name=experiment]");
  const strengthInput = settings.querySelector("[name=strength]");
  const speedInput = settings.querySelector("[name=speed]");
  const status = controls.querySelector(".live-phase");
  const seed = Number(comparison.dataset.seed);
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const panels = [];
  let sequence = 0;
  let pending = 0;
  let visible = false;
  let paused = motion.matches;
  let fieldOn = false;
  let strength = Number(strengthInput.defaultValue);
  let speed = Number(speedInput.defaultValue);
  let timer = null;
  let failed = false;

  function updatePlayback() {
    playButton.textContent = paused ? "Resume" : "Pause";
    const running = visible && !paused && !document.hidden && !failed;
    if (running === (timer !== null)) return;
    if (running) {
      // Twenty batches make one sweep. At 50 ms per tick, speed batches
      // per tick aim for speed sweeps per second.
      timer = setInterval(() => {
        if (pending === 0) groupRequest("step", () => ({ count: speed }));
      }, 50);
    } else {
      clearInterval(timer);
      timer = null;
    }
  }

  function updateStatus(message) {
    if (status.textContent !== message) status.textContent = message;
  }

  function fallback() {
    failed = true;
    updatePlayback();
    observer.disconnect();
    document.removeEventListener("visibilitychange", updatePlayback);
    motion.removeEventListener("change", motionChanged);
    for (const { worker, canvas, poster } of panels) {
      worker.terminate();
      canvas.hidden = true;
      poster.hidden = false;
    }
    controls.hidden = settings.hidden = true;
  }

  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    updatePlayback();
  });
  function motionChanged(event) {
    if (event.matches) {
      paused = true;
      updatePlayback();
    }
  }

  function groupRequest(type, dataForPanel) {
    // Wait for all three snapshots before presenting a frame. If a worker
    // takes longer to respond, everyone slows down by the same amount.
    sequence++;
    pending = panels.length;
    for (const [index, panel] of panels.entries()) {
      panel.worker.postMessage({ ...dataForPanel(index), type, id: sequence });
    }
  }

  function paintGroup() {
    for (const panel of panels) {
      drawLattice(panel.context, panel.pixels, panel.frame.snapshot);
      panel.poster.hidden = true;
      panel.canvas.hidden = false;
    }
    const { strength: current, target, fieldOn: active } = panels[0].frame;
    if (active) {
      if (target === 0 && current === 0) updateStatus("Drawing field set to zero");
      else updateStatus(current === target ? "Drawing field on" : "Adjusting drawing field");
    } else {
      updateStatus(current === 0 ? "Press Start to reveal the portrait." : "Releasing drawing field");
    }
    controls.hidden = settings.hidden = false;
  }

  function configure(index) {
    const [label, temperature, coupling, viewLabel] = experiments[experiment.value][index];
    const { figure, canvas } = panels[index];
    figure.querySelector(".comparison-label").textContent = label;
    figure.querySelector(".comparison-values").textContent = `T = ${temperature} · J = ${coupling}`;
    viewLabels[index].textContent = viewLabel;
    canvas.setAttribute("aria-label", `Spin lattice, ${label.toLowerCase()}, temperature ${temperature}, coupling ${coupling}`);
    return { temperature, coupling, seed, strength };
  }

  function applySettings() {
    for (const [index, panel] of panels.entries()) {
      panel.worker.postMessage({ type: "settings", config: configure(index) });
    }
  }

  function restart() {
    fieldOn = false;
    fieldButton.textContent = "Start";
    applySettings();
    groupRequest("reset", () => ({ seed }));
  }

  try {
    for (const figure of figures) {
      const canvas = figure.querySelector("canvas");
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw new Error("Canvas unavailable");
      const pixels = context.createImageData(canvas.width, canvas.height);
      const worker = new Worker(new URL("live-worker.js", import.meta.url));
      const panel = { figure, canvas, context, pixels, worker, poster: figure.querySelector("img") };
      panels.push(panel);
      worker.onerror = fallback;
      worker.onmessage = ({ data }) => {
        if (failed || data.id !== sequence) return;
        panel.frame = data;
        if (--pending === 0) paintGroup();
      };
    }
    const { width, height } = panels[0].canvas;
    const [opening, field] = await Promise.all([
      readLattice(comparison.dataset.opening, width * height),
      readLattice(comparison.dataset.field, width * height),
    ]);
    if (failed) return;
    fieldButton.onclick = () => {
      fieldOn = !fieldOn;
      fieldButton.textContent = fieldOn ? "Stop" : "Start";
      for (const { worker } of panels) worker.postMessage({ type: "field", enabled: fieldOn });
    };
    playButton.onclick = () => {
      paused = !paused;
      updatePlayback();
    };
    resetButton.onclick = experiment.onchange = restart;
    strengthInput.onchange = () => {
      if (!strengthInput.value || !strengthInput.validity.valid) strengthInput.value = strength;
      strength = strengthInput.valueAsNumber;
      applySettings();
    };
    speedInput.onchange = () => {
      if (!speedInput.value || !speedInput.validity.valid) speedInput.value = speed;
      speed = speedInput.valueAsNumber;
    };
    updatePlayback();
    groupRequest("init", index => ({ width, height, opening, field, config: configure(index) }));
    document.addEventListener("visibilitychange", updatePlayback);
    motion.addEventListener("change", motionChanged);
    observer.observe(comparison.querySelector(".comparison-grid"));
  } catch {
    fallback();
  }
}

document.querySelectorAll("[data-comparison]").forEach(mount);
