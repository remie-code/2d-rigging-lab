import unittest

import numpy as np

from bench import Index, update


def reference(query, part):
    """Enumerate small paths independently, including the initial diagonal."""
    def paths(i, j):
        if i == j == 0:
            return 0
        if i == 0 or j == 0:
            return np.inf
        cost = 1 - (query[i-1] @ part[j-1] + query[i] @ part[j]) / 2
        return min(paths(i-1, j) + cost, paths(i, j-1) + cost, paths(i-1, j-1) + 2 * cost)

    n, m = len(query) - 1, len(part) - 1
    endpoints = (query[0] @ part[0] + query[-1] @ part[-1]) / 2
    return .4 * endpoints + .6 * (1 - paths(n, m) / (n + m))


class BenchTest(unittest.TestCase):
    def test_ragged_paths_mix_each_fragment_before_maximizing(self):
        a, b, c = np.eye(3)
        docs = [("x", [a, c, a, c]), ("x", [a, b, b]), ("y", [b, a]), ("z", [c])]
        index = Index(docs)
        self.assertEqual(list(index.ids), ["x", "y"])
        for query in (np.array([a, b, c]), np.array([c, b]), np.array([c, a, b, a])):
            expected = [max(reference(query, part) for owner, part in docs if owner == key)
                        for key in index.ids]
            np.testing.assert_allclose(index.scores(query), expected, atol=1e-6)

    def test_reuse_reorders_repeats_and_evicts(self):
        calls = []

        def encode(texts):
            calls.append(texts)
            return [[ord(t)] for t in texts]

        cache = {}
        for window in ("aab", "bac", "cc", "ac"):
            cache, result, _ = update(cache, window, encode)
            self.assertEqual(set(cache), set(window))
            self.assertEqual(result[:, 0].tolist(), list(map(ord, window)))
        self.assertEqual(calls, [["a", "b"], ["c"], ["a"]])

    def test_invalid_vectors_and_short_inputs_are_not_scores(self):
        with self.assertRaises(ValueError):
            Index([("x", [[0], [np.nan]])])
        index = Index([("x", np.eye(2))])
        for query in ([[1, 0]], [[1, 0], [0, 0]]):
            with self.assertRaises(ValueError):
                index.scores(np.array(query))

    def test_incomplete_encoding_keeps_previous_cache(self):
        cache = {"x": [1]}
        with self.assertRaises(ValueError):
            update(cache, "xy", lambda texts: [])
        self.assertEqual(cache, {"x": [1]})


if __name__ == "__main__":
    unittest.main()
