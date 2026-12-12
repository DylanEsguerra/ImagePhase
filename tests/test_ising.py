import unittest

import numpy as np

from ising import IsingSimulation, total_energy


class IsingTests(unittest.TestCase):
    def test_local_energy_matches_hamiltonian_including_wrapped_edges(self):
        rng = np.random.default_rng(32)
        for shape in [(5, 7), (2, 3)]:
            spins = rng.choice([-1, 1], size=shape)
            for field in [np.zeros(shape), rng.normal(size=shape)]:
                for coupling in (0, 1, 2.5):
                    sim = IsingSimulation(spins, field, temperature=1, rng=rng, coupling=coupling)
                    before = total_energy(spins, field, coupling=coupling)
                    for row, col in np.ndindex(shape):
                        with self.subTest(shape=shape, row=row, col=col, coupling=coupling):
                            flipped = spins.copy()
                            flipped[row, col] *= -1
                            after = total_energy(flipped, field, coupling=coupling)
                            self.assertAlmostEqual(sim.energy_change(row, col), after - before)

    def test_seeded_trajectory_is_independent_of_frame_spacing(self):
        field = np.full((8, 12), 1.8)
        first = IsingSimulation.random(field, 1.2, seed=19)
        second = IsingSimulation.random(field, 1.2, seed=19)
        initial, _, final = first.frames([0, 19, 33000])
        np.testing.assert_array_equal(initial, second.snapshot())
        second.advance(33000)
        np.testing.assert_array_equal(final, second.snapshot())
        self.assertEqual(first.attempts, 33000)
        self.assertEqual(final.dtype, np.int8)

    def test_zero_temperature_rejects_uphill_moves(self):
        field = np.ones((6, 9))
        sim = IsingSimulation.random(field, 0, seed=17, spin_up_probability=1)
        sim.advance(500)
        np.testing.assert_array_equal(sim.snapshot(), field)

    def test_zero_temperature_accepts_downhill_moves(self):
        field = np.full((4, 5), 6.0)
        sim = IsingSimulation.random(field, 0, seed=19, spin_up_probability=0)
        sim.advance(500)
        np.testing.assert_array_equal(sim.snapshot(), np.ones(field.shape))


if __name__ == "__main__":
    unittest.main()
