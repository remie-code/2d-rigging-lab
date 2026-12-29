import json
from types import SimpleNamespace
import unittest

import numpy as np

from diary_index import Fragment
from ruri_worker import serve
from sequence_match import SequenceMatch
import test_diary_index


class Encoder(test_diary_index.Encoder):
    def encode(self, texts, *, query):
        self.calls.append((query, texts))
        return np.eye(3, dtype=np.float32)[[len(t) % 3 for t in texts]]


def reference(x, y):
    def paths(i, j):
        if i == j == 0:
            return 0
        if not i or not j:
            return float("inf")
        cost = 1 - (x[i-1] @ y[j-1] + x[i] @ y[j]) / 2
        return min(paths(i-1, j) + cost, paths(i, j-1) + cost, paths(i-1, j-1) + 2 * cost)
    n, m = len(x) - 1, len(y) - 1
    return .4 * (x[0] @ y[0] + x[-1] @ y[-1]) / 2 + .6 * (1 - paths(n, m) / (n + m))


def make_index(parts):
    vectors = dict(zip("abc", np.eye(3, dtype=np.float32)))
    fragments = {i: Fragment(owner, "revision", str(i), "date", "source", "private", "path", "blob", keys, i)
                 for i, (owner, keys) in enumerate(parts)}
    return SimpleNamespace(encoder=Encoder(), vectors=vectors, fragments=fragments)


class SequenceTest(unittest.TestCase):
    def test_d6_shares_vectors_but_keeps_overlapping_and_duplicate_windows(self):
        index = make_index([("x", "abcbca"), ("y", "bcbcab"), ("z", "abcbca")])
        matcher = SequenceMatch(index)
        self.assertEqual(matcher.points.shape, (3, 3))
        query = np.stack([index.vectors[k] for k in "abcaccba"])
        expected = [reference(query, [index.vectors[k] for k in f.keys]) for f in matcher.fragments]
        np.testing.assert_allclose(matcher.similarities(query), expected, atol=1e-6)
        candidates, _ = matcher.rank(query)
        self.assertEqual({c["experienceId"]: c["sentenceStart"] for c in candidates}, {"x": 0, "y": 1, "z": 2})

    def test_scalar_paths_unequal_lengths_and_one_max_per_experience(self):
        index = make_index([("x", "acac"), ("y", "ab"), ("x", "abb"), ("z", "ccab")])
        matcher = SequenceMatch(index)
        for keys in ("abc", "cb", "caba"):
            query = np.stack([index.vectors[k] for k in keys])
            expected = [reference(query, [index.vectors[k] for k in f.keys]) for f in matcher.fragments]
            np.testing.assert_allclose(matcher.similarities(query), expected, atol=1e-6)
            candidates, _ = matcher.rank(query)
            self.assertEqual(len(candidates), 3)
            selected = next(c for c in candidates if c["experienceId"] == "x")
            best = max((score, f.fragmentId) for score, f in zip(expected, matcher.fragments)
                       if f.experienceId == "x")
            self.assertAlmostEqual(selected["similarity"], best[0], places=6)
            self.assertEqual(selected["fragmentId"], best[1])

    def test_standardization_precedes_top_30_and_handles_empty_or_constant(self):
        matcher = SequenceMatch(make_index([("first", "ab")] + [(str(i), "cc") for i in range(36)]))
        query = np.eye(3, dtype=np.float32)[:2]
        candidates, zero = matcher.rank(query)
        self.assertFalse(zero)
        self.assertEqual(len(candidates), 30)
        self.assertAlmostEqual(candidates[0]["z"], 6)
        same = SequenceMatch(make_index([("x", "aa"), ("y", "aa")]))
        self.assertTrue(same.rank(query)[1])
        self.assertEqual(SequenceMatch(make_index([])).match({}, ["a", "b"])["candidates"], [])

    def test_reuse_exact_text_but_not_evicted_rows_or_a_new_scope(self):
        index = make_index([("x", "ab"), ("y", "bc")])
        matcher = SequenceMatch(index)
        stream = dict(venue="stream", generation=1, roleId="a")
        for texts, new in [(["a", "a", "bc"], 2), (["bc", "a"], 0), (["bc", "xyz"], 1),
                           (["a", "bc"], 1)]:
            result = matcher.match(stream, texts)
            self.assertEqual(result["encoded"], new)
            self.assertEqual(result["reused"], len(texts) - new)
            fresh = SequenceMatch(make_index([("x", "ab"), ("y", "bc")])).match(stream, texts)
            self.assertEqual(result["candidates"], fresh["candidates"])
        for change in (dict(venue="discord"), dict(roleId="b"), dict(generation=2)):
            self.assertEqual(matcher.match({**stream, **change}, ["a", "bc"])["encoded"], 2)
            self.assertEqual(matcher.match(stream, ["a", "bc"])["encoded"], 2)

    def test_worker_ranking_has_no_text_and_passage_requires_current_reference(self):
        fixture = test_diary_index.DiaryTest()
        fixture.setUp()
        self.addCleanup(fixture.doCleanups)
        files = [fixture.write("春。夏。\n\n秋の夕べ。日暮れ。\n\n冬。\n\n雪。")]
        responses = []
        def requests():
            yield json.dumps(dict(op="init", cacheDir=str(fixture.cache), modelDir="", device="auto"))
            refresh = dict(op="refresh", roleId="first", dir=str(fixture.role), files=files)
            yield json.dumps(refresh)
            match = dict(op="match", scope={"generation": 1}, texts=["春。", "夏。"])
            yield json.dumps(match)
            yield json.dumps(match)
            reference = responses[-1]["candidates"][0]
            yield json.dumps(dict(op="current", reference=reference, passage=True))
            yield json.dumps(dict(op="current", reference={**reference, "revision": "old"}, passage=True))
            yield json.dumps(refresh)
            yield json.dumps(match)
            fixture.write("更新。変更。")
            yield json.dumps(dict(op="current", reference=reference, passage=True))
            yield json.dumps(match)
        serve(requests(), responses.append, factory=lambda *_: Encoder())
        self.assertEqual(responses[2]["encoded"], 2)
        self.assertEqual(responses[3]["reused"], 2)
        self.assertNotIn("春", str(responses[:4]))
        self.assertEqual(responses[2]["candidates"][0]["sentenceStart"], 0)
        self.assertEqual(set(responses[4]["passage"]), {"date", "source", "excerpt"})
        self.assertEqual(responses[4]["passage"]["excerpt"], "春。夏。\n\n秋の夕べ。日暮れ。\n\n冬。\n\n雪。")
        self.assertNotIn("passage", responses[5])
        self.assertEqual(responses[7]["encoded"], 2)
        self.assertEqual(responses[8]["reason"], "stale-source")
        self.assertFalse(responses[9]["ok"])


if __name__ == "__main__":
    unittest.main()
