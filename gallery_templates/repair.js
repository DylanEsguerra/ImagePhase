import { drawLattice, readLattice } from "./live.js";

const dataPositions = [3, 5, 6, 7];
const checkPositions = [[1, 3, 5, 7], [2, 3, 6, 7], [4, 5, 6, 7]];
const codeRate = dataPositions.length / 7;

export function channelCapacity(noiseRate) {
  // A binary symmetric channel loses the binary entropy of its flip rate.
  if (noiseRate === 0 || noiseRate === 1) return 1;
  const unchanged = 1 - noiseRate;
  return 1 + noiseRate * Math.log2(noiseRate) + unchanged * Math.log2(unchanged);
}

export function encode([a, b, c, d]) {
  return [a ^ b ^ d, a ^ c ^ d, a, b ^ c ^ d, b, c, d];
}

export function syndrome(bits) {
  // XOR the one-based positions containing a 1. Each binary place in
  // the result is one of the three even-parity checks.
  return bits.reduce((position, bit, index) => bit ? position ^ (index + 1) : position, 0);
}

export function transmit(original, noiseRate = 0.02) {
  const received = new Uint8Array(original.length);
  const repaired = new Uint8Array(original.length);
  let receivedErrors = 0;
  let repairedErrors = 0;
  let example;
  let seed = 42;

  // Reuse the same sample per bit so raising the noise adds flips
  // to the existing transmission.
  function flipBit() {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296 < noiseRate;
  }

  for (let offset = 0; offset < original.length; offset += 4) {
    const pixels = Array.from({ length: 4 }, (_, i) => original[offset + i] ?? 0);
    const sent = encode(pixels);
    let flips = 0;
    const noisy = sent.map(bit => {
      if (!flipBit()) return bit;
      flips++;
      return bit ^ 1;
    });
    const position = syndrome(noisy);
    const corrected = noisy.slice();
    if (position) corrected[position - 1] ^= 1;

    for (const [i, dataPosition] of dataPositions.entries()) {
      const pixel = offset + i;
      if (pixel >= original.length) break;
      received[pixel] = noisy[dataPosition - 1];
      repaired[pixel] = corrected[dataPosition - 1];
      receivedErrors += Number(received[pixel] !== original[pixel]);
      repairedErrors += Number(repaired[pixel] !== original[pixel]);
    }
    // Pick a real repaired data bit near the center of the portrait.
    const dataIndex = dataPositions.indexOf(position);
    if (flips === 1 && dataIndex >= 0 && offset + dataIndex < original.length &&
        (!example || Math.abs(offset - original.length / 2) < Math.abs(example.offset - original.length / 2))) {
      example = { noisy, corrected, position, offset, dataIndex };
    }
  }
  return { received, repaired, receivedErrors, repairedErrors, example };
}

function showExample(details, example, width) {
  const { offset, noisy, corrected, position, dataIndex } = example;
  const pixel = offset + dataIndex;
  const row = Math.floor(pixel / width) + 1;
  const column = pixel % width + 1;
  details.querySelector(".repair-location").textContent =
    `In this block, the flipped data bit came from row ${row}, column ${column} of the portrait.`;

  const rows = [...details.querySelectorAll("tbody tr")];
  for (const [index, bits] of [noisy, corrected].entries()) {
    for (const [i, cell] of [...rows[index].querySelectorAll("td")].entries()) {
      cell.textContent = bits[i];
      cell.classList.toggle("repaired-bit", i + 1 === position);
    }
  }
  const checks = details.querySelector(".repair-checks");
  checks.replaceChildren();
  for (const positions of checkPositions) {
    const failed = positions.reduce((sum, index) => sum + noisy[index - 1], 0) % 2;
    const check = document.createElement("li");
    check.textContent = `Check ${positions[0]} covers positions ${positions.join(", ")} and ${failed ? "fails" : "passes"}.`;
    checks.append(check);
  }
  details.querySelector(".repair-explanation").textContent =
    `The failed check numbers add to ${position}. The decoder flips bit ${position} and recovers the four image bits at positions 3, 5, 6, and 7.`;
  details.hidden = false;
}

async function mount(section) {
  const status = section.querySelector(".repair-status");
  const figure = section.querySelector(".repair-image");
  const canvas = figure.querySelector("canvas");
  const button = section.querySelector("button");
  const channel = section.querySelector(".repair-channel");
  const noise = channel.querySelector("input");
  const noiseLabel = channel.querySelector("output");
  const capacity = channel.querySelector(".repair-capacity");
  const example = section.querySelector(".repair-example");
  const { width, height } = canvas;
  const count = new Intl.NumberFormat("en");
  try {
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("Canvas unavailable");
    const original = new Uint8Array(await readLattice(section.dataset.field, width * height));
    const pixels = context.createImageData(width, height);
    let transmission;
    let repaired = false;
    let pendingFrame = null;
    channel.querySelector(".repair-code-rate").textContent = codeRate.toFixed(3);

    function paint() {
      drawLattice(context, pixels, repaired ? transmission.repaired : transmission.received);
      figure.querySelector("figcaption").textContent = repaired ? "Decoded portrait" : "Received portrait";
      button.textContent = repaired ? "Show received portrait" : "Repair portrait";
      status.textContent = repaired
        ? `${count.format(transmission.repairedErrors)} pixels are wrong after repair, compared with ${count.format(transmission.receivedErrors)} on arrival.`
        : `${count.format(transmission.receivedErrors)} of ${count.format(original.length)} pixels are wrong.`;
    }

    function updateChannel() {
      pendingFrame = null;
      const percent = noise.valueAsNumber;
      const noiseRate = percent / 100;
      noiseLabel.value = `${percent}%`;
      noise.setAttribute("aria-valuetext", `${percent} percent`);
      capacity.textContent = channelCapacity(noiseRate).toFixed(3);
      transmission = transmit(original, noiseRate);
      example.hidden = !transmission.example;
      if (transmission.example) showExample(example, transmission.example, width);
      paint();
    }

    noise.oninput = () => {
      if (pendingFrame === null) pendingFrame = requestAnimationFrame(updateChannel);
    };
    button.onclick = () => {
      repaired = !repaired;
      paint();
    };
    updateChannel();
    figure.hidden = button.hidden = channel.hidden = false;
  } catch {
    status.textContent = "The portrait transmission couldn’t load.";
  }
}

const section = document.querySelector("[data-repair]");
if (section && window.IntersectionObserver) {
  const observer = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) return;
    observer.disconnect();
    mount(section);
  }, { rootMargin: "200px" });
  observer.observe(section);
} else if (section) {
  mount(section);
}
