const ink = "#211f1c";
const rust = "#873a26";
const teal = "#336663";
const rule = "#e3ddd1";
const stepSize = 0.01;
const lastStep = 3500;

function lorenzDerivative([x, y, z]) {
  return [10 * (y - x), x * (28 - z) - y, x * y - (8 / 3) * z];
}

export function lorenzStep(state) {
  // Fourth-order Runge–Kutta samples the velocity four times per step.
  // Both trajectories use the same fixed time step and equations.
  const shift = (slope, dt) => state.map((value, i) => value + dt * slope[i]);
  const k1 = lorenzDerivative(state);
  const k2 = lorenzDerivative(shift(k1, stepSize / 2));
  const k3 = lorenzDerivative(shift(k2, stepSize / 2));
  const k4 = lorenzDerivative(shift(k3, stepSize));
  return state.map((value, i) =>
    value + (stepSize / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
}

function trajectory(start) {
  const points = [start];
  for (let i = 0; i < lastStep; i++) points.push(lorenzStep(points[i]));
  return points;
}

function mountPlot(section, paint) {
  const figure = section.querySelector(".dynamics-plot");
  const canvas = figure.querySelector("canvas");
  const context = canvas.getContext("2d");
  if (!context) return null;
  figure.hidden = false;
  section.querySelector(".dynamics-controls").hidden = false;

  function render() {
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const density = Math.min(window.devicePixelRatio || 1, 2);
    const pixelsWide = Math.round(width * density);
    const pixelsHigh = Math.round(height * density);
    if (canvas.width !== pixelsWide || canvas.height !== pixelsHigh) {
      canvas.width = pixelsWide;
      canvas.height = pixelsHigh;
    }
    context.setTransform(pixelsWide / width, 0, 0, pixelsHigh / height, 0, 0);
    context.clearRect(0, 0, width, height);
    context.font = "12px system-ui, sans-serif";
    context.fillStyle = ink;
    paint(context, width, height);
  }

  if (typeof ResizeObserver === "function") {
    const observer = new ResizeObserver(render);
    observer.observe(canvas);
  } else {
    window.addEventListener("resize", render);
  }
  render();
  return render;
}

function stroke(context, color, width, path) {
  context.beginPath();
  path();
  context.strokeStyle = color;
  context.lineWidth = width;
  context.stroke();
}

function dot(context, x, y, color, radius) {
  context.beginPath();
  context.arc(x, y, radius, 0, 2 * Math.PI);
  context.fillStyle = color;
  context.fill();
}

function mountLorenz(section) {
  const play = section.querySelector(".dynamics-play");
  const reset = section.querySelector(".dynamics-reset");
  const distance = section.querySelector(".dynamics-distance span");
  const a = trajectory([1, 1, 1]);
  const b = trajectory([1.001, 1, 1]);
  let elapsed = 0;
  let index = 0;
  let previousTime;
  let frame = null;
  let background;
  let backgroundWidth;
  let backgroundHeight;

  const render = mountPlot(section, (context, width, height) => {
    const plotWidth = Math.min(width - 46, (height - 40) * 1.65);
    const center = width / 2;
    const top = 16, bottom = height - 24;
    const x = value => center + (value / 44) * plotWidth;
    const z = value => bottom - (value / 52) * (bottom - top);

    context.textAlign = "center";
    context.fillText("x", center, height - 7);
    context.fillText("z", center - plotWidth / 2 - 8, top + 5);
    stroke(context, rule, 1, () => {
      context.moveTo(x(-22), bottom);
      context.lineTo(x(22), bottom);
      context.moveTo(x(-22), bottom);
      context.lineTo(x(-22), top);
    });

    // The faint reference path only changes when the plot is resized.
    if (width !== backgroundWidth || height !== backgroundHeight) {
      background = new Path2D();
      for (let i = 0; i <= lastStep; i += 3) background.lineTo(x(a[i][0]), z(a[i][2]));
      backgroundWidth = width;
      backgroundHeight = height;
    }
    context.strokeStyle = "#d5ccbc";
    context.lineWidth = 0.8;
    context.stroke(background);

    for (const [points, color, dash] of [[a, rust, []], [b, teal, [4, 3]]]) {
      context.setLineDash(dash);
      stroke(context, color, 1.7, () => {
        for (let i = Math.max(0, index - 300); i <= index; i++) context.lineTo(x(points[i][0]), z(points[i][2]));
      });
      context.setLineDash([]);
      dot(context, x(points[index][0]), z(points[index][2]), color, 3.5);
    }
  });
  if (!render) return;

  function paintFrame() {
    const separation = Math.hypot(...a[index].map((value, axis) => value - b[index][axis]));
    distance.textContent = separation.toPrecision(3);
    render();
  }

  function animate(time) {
    if (previousTime !== undefined) {
      // Speed up playback without changing the integration step. Cap
      // catch-up so returning to a background tab doesn't skip the reveal.
      elapsed += Math.min(time - previousTime, 100) * 0.26;
    }
    previousTime = time;
    index = Math.min(lastStep, Math.floor(elapsed));
    paintFrame();
    if (index < lastStep) {
      frame = requestAnimationFrame(animate);
    } else {
      frame = null;
      play.textContent = "Replay trajectories";
    }
  }

  function pause() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    previousTime = undefined;
    play.textContent = "Play trajectories";
  }

  play.onclick = () => {
    if (frame !== null) {
      pause();
      return;
    }
    if (index === lastStep) elapsed = index = 0;
    play.textContent = "Pause trajectories";
    frame = requestAnimationFrame(animate);
  };
  reset.onclick = () => {
    pause();
    elapsed = index = 0;
    paintFrame();
  };
}

document.querySelectorAll("[data-lorenz]").forEach(mountLorenz);
