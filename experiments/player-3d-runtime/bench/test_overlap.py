"""Use synthetic 2D timestamps and 3D notices. No player or GPU required."""
import unittest

from overlap import utc_tick, window
from test_report import notice, row, sample


class TestOverlap(unittest.TestCase):
    def test_utc(self):
        data = dict(launch=dict(qpc=100, utcMs=2000), exited=dict(qpc=1100, utcMs=3000))
        self.assertEqual(utc_tick("1970-01-01T00:00:02.500Z", data), 600)
        with self.assertRaises(ValueError):
            utc_tick("1970-01-01T00:00:03.001Z", data)

    def test_source_interval(self):
        # First notification arrives in the window but refers to an earlier frame.
        rows = [row(99, 1), row(100, 2), row(115, 3), row(130, 4)]
        events = [notice(107, 1), notice(112, 2), notice(115, 5000), notice(118, 3, name="other"),
                  notice(132, 3), notice(145, 4)]
        samples = [sample(98, 0), sample(105, 10000), sample(125, 20000), sample(130, 30000)]
        summary = window(rows, events, samples, [], 1000, 100, 130)
        self.assertEqual(summary["updates"], 2)
        self.assertEqual(summary["observed"], 2)
        self.assertEqual(summary["faults"]["identity"], 1)
        self.assertEqual(summary["faults"]["unknown"], 1)
        self.assertEqual(summary["load"]["wallSeconds"], .02)


if __name__ == "__main__":
    unittest.main()
