"""Random-site Metropolis dynamics on a periodic, rectangular lattice.

A spin is a value of -1 or +1. The energy is
H = -J Σ_(i,j) s_i s_j - Σ_i h_i s_i, with each bond counted once.
For J > 0, the first term favors agreement between neighbors. The second favors
agreement with the sign of the field h_i, which the gallery gets from ink
and paper. Temperature is given in units where Boltzmann's constant is 1.
"""

import math

import numpy as np


def total_energy(spins, field, *, coupling=1.0):
    """Count each right and down bond once, weighted by the coupling J."""
    spins = np.asarray(spins, dtype=np.int64)
    bonds = np.roll(spins, -1, axis=0) + np.roll(spins, -1, axis=1)
    return -coupling * np.sum(spins * bonds) - np.sum(spins * field)


class IsingSimulation:
    def __init__(self, spins, field, temperature, rng, *, coupling=1.0):
        spins = np.asarray(spins)
        field = np.asarray(field, dtype=float)
        if spins.ndim != 2 or min(spins.shape) < 2 or spins.shape != field.shape:
            raise ValueError("Spins and field must have the same shape, at least 2 × 2.")
        if not np.isin(spins, (-1, 1)).all() or not np.isfinite(field).all():
            raise ValueError("Spins must be ±1 and field values must be finite.")
        if not math.isfinite(temperature) or temperature < 0:
            raise ValueError("Temperature must be finite and nonnegative.")
        if not math.isfinite(coupling) or coupling < 0:
            raise ValueError("Coupling must be finite and nonnegative.")
        self.shape = spins.shape
        self.rng = rng
        self.temperature = temperature
        self.coupling = coupling
        self.attempts = 0
        self._spins = spins.tolist()
        self._field = field.tolist()
        height, width = self.shape
        # A neighbor beyond one edge is on the opposite edge of the lattice.
        self._above = [(row - 1) % height for row in range(height)]
        self._below = [(row + 1) % height for row in range(height)]
        self._left = [(col - 1) % width for col in range(width)]
        self._right = [(col + 1) % width for col in range(width)]

    @classmethod
    def random(cls, field, temperature, *, seed=None, spin_up_probability=0.5, coupling=1.0):
        if not 0 <= spin_up_probability <= 1:
            raise ValueError("Spin-up probability must be between 0 and 1.")
        rng = np.random.default_rng(seed)
        spins = np.where(rng.random(np.shape(field)) < spin_up_probability, 1, -1)
        return cls(spins, field, temperature, rng, coupling=coupling)

    def energy_change(self, row, col):
        spins = self._spins
        neighbors = (
            spins[self._above[row]][col] + spins[self._below[row]][col]
            + spins[row][self._left[col]] + spins[row][self._right[col]]
        )
        # Flipping s_i reverses the sign of its four bond terms and its
        # field term. All other terms cancel when we compute H_after - H_before.
        # J weights neighbor agreement. h_i is the signed bias from the drawing.
        return 2 * spins[row][col] * (self.coupling * neighbors + self._field[row][col])

    def advance(self, attempts):
        """Attempt flips at sites sampled uniformly with replacement."""
        if attempts < 0:
            raise ValueError("Attempt count must be nonnegative.")
        height, width = self.shape
        temperature = self.temperature
        # Draw interleaved variates so checkpoint spacing does not change the run.
        for start in range(0, attempts, 32768):
            count = min(32768, attempts - start)
            samples = self.rng.random((count, 3))
            rows = (samples[:, 0] * height).astype(int).tolist()
            cols = (samples[:, 1] * width).astype(int).tolist()
            for row, col, chance in zip(rows, cols, samples[:, 2].tolist()):
                change = self.energy_change(row, col)
                # Energy-neutral and downhill moves always pass. Uphill
                # moves pass with Boltzmann probability; at T = 0 it is zero.
                if change <= 0 or (temperature > 0 and chance < math.exp(-change / temperature)):
                    self._spins[row][col] *= -1
        self.attempts += attempts

    def snapshot(self):
        return np.array(self._spins, dtype=np.int8)

    def frames(self, checkpoints):
        """Yield independent snapshots at absolute attempted-flip counts."""
        for target in checkpoints:
            self.advance(target - self.attempts)
            yield self.snapshot()
