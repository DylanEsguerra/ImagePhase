// Random-site Metropolis dynamics, matching the update rule in ising.py.
let opening, field, spins, neighbors, config, randomState, width, height;
let currentStrength = 0;
let targetStrength = 0;
let rampPerSweep = 0;
let fieldOn = false;
let timer;
let lastTick;
let attemptCredit = 0;
const RAMP_SWEEPS = 30;

function random() {
  // Mulberry32 gives a reproducible sequence for an unsigned 32-bit seed.
  randomState = (randomState + 0x6d2b79f5) >>> 0;
  let value = Math.imul(randomState ^ (randomState >>> 15), randomState | 1);
  value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
  return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
}

function initialize(message) {
  ({ width, height, config } = message);
  opening = Int8Array.from(new Uint8Array(message.opening), value => 2 * value - 1);
  field = Int8Array.from(new Uint8Array(message.field), value => 2 * value - 1);
  neighbors = new Int32Array(opening.length * 4);
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const index = (row * width + col) * 4;
      // Wrap every edge so each site has four neighbors.
      neighbors[index] = ((row + height - 1) % height) * width + col;
      neighbors[index + 1] = ((row + 1) % height) * width + col;
      neighbors[index + 2] = row * width + (col + width - 1) % width;
      neighbors[index + 3] = row * width + (col + 1) % width;
    }
  }
  reset(config.seed, message.id);
}

function reset(seed, id) {
  spins = opening.slice();
  randomState = seed;
  currentStrength = 0;
  targetStrength = 0;
  rampPerSweep = 0;
  fieldOn = false;
  attemptCredit = 0;
  lastTick = performance.now();
  frame(id);
}

function advance(attempts, strength) {
  const { temperature, coupling } = config;
  // Neighbor sums are -4, -2, 0, 2 or 4. Index by the sum and field
  // sign relative to the current spin to avoid exp() on every proposal.
  const probabilities = [];
  for (let sum = -4; sum <= 4; sum += 2) {
    for (const sign of [-1, 1]) {
      // Flipping s changes the energy by 2s(J * neighbor sum + h).
      const change = 2 * (coupling * sum + strength * sign);
      probabilities.push(change <= 0 ? 1 : temperature > 0 ? Math.exp(-change / temperature) : 0);
    }
  }
  for (let attempt = 0; attempt < attempts; attempt++) {
    // Sites are drawn with replacement. A sweep is N such proposals.
    const site = Math.floor(random() * spins.length);
    const index = site * 4;
    const spin = spins[site];
    const sum = spin * (spins[neighbors[index]] + spins[neighbors[index + 1]] +
      spins[neighbors[index + 2]] + spins[neighbors[index + 3]]);
    const probability = probabilities[sum + 4 + (spin * field[site] + 1) / 2];
    if (random() < probability) spins[site] = -spin;
  }
}

function frame(id) {
  const snapshot = spins.slice();
  postMessage({
    snapshot, strength: currentStrength, fieldOn, target: targetStrength, id,
  }, [snapshot.buffer]);
}

function updateTarget() {
  const target = fieldOn ? config.strength : 0;
  if (target === targetStrength) return;
  // Use the larger strength to keep a full reveal or release at 30 sweeps.
  rampPerSweep = Math.max(currentStrength, target) / RAMP_SWEEPS;
  targetStrength = target;
}

function batchSize() {
  return Math.max(1, Math.round(spins.length / 20));
}

function advanceBatches(count) {
  const batch = batchSize();
  for (let i = 0; i < count; i++) {
    const distance = targetStrength - currentStrength;
    const step = rampPerSweep * batch / spins.length;
    currentStrength = Math.abs(distance) <= step ? targetStrength : currentStrength + Math.sign(distance) * step;
    advance(batch, currentStrength);
  }
}

function tick() {
  const now = performance.now();
  // Limit catch-up after a stall. Step in fixed fractions of a sweep so
  // wall-clock jitter doesn't change the sequence of ramp strengths.
  attemptCredit += Math.min((now - lastTick) / 1000, 0.1) * config.speed * spins.length;
  lastTick = now;
  const batch = batchSize();
  const count = Math.floor(attemptCredit / batch);
  if (!count) return;
  advanceBatches(count);
  attemptCredit -= batch * count;
  frame();
}

self.onmessage = ({ data }) => {
  switch (data.type) {
    case "init":
      initialize(data);
      break;
    case "run":
      clearInterval(timer);
      lastTick = performance.now();
      if (data.running) timer = setInterval(tick, 50);
      break;
    case "field":
      fieldOn = data.enabled;
      updateTarget();
      frame();
      break;
    case "settings":
      config = data.config;
      updateTarget();
      frame();
      break;
    case "reset":
      reset(data.seed, data.id);
      break;
    case "step":
      // The comparison page advances all three workers by the same count.
      advanceBatches(data.count);
      frame(data.id);
      break;
  }
};
