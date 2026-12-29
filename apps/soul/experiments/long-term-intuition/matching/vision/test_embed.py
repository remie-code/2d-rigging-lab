import unittest

import numpy as np

from embed import OUT, ROOT, add_texts, combine, corpus, divide, frame_ids, normalize, read


class EmbeddingTest(unittest.TestCase):
    def test_repeat_only_across_snapshots_and_when_unchanged(self):
        texts = {}
        first = {"id": "x", "text": "前の記憶"}
        add_texts(texts, [first])
        add_texts(texts, [first])
        self.assertEqual(len(texts), 1)
        with self.assertRaises(ValueError):
            add_texts(texts, [first, first])
        with self.assertRaises(ValueError):
            add_texts(texts, [{"id": "x", "text": "後の記憶"}])

    def test_no_truncation_and_weighted_pooling(self):
        tokens = list(range(10, 137))
        chunks = list(divide(tokens, 1, 0))
        self.assertEqual([n for _, n in chunks], [63, 63, 1])
        self.assertEqual([t for row, n in chunks for t in row[:n]], tokens)
        for row, n in chunks:
            self.assertEqual(row[n:], [1] + [0] * (63 - n))
        vectors = np.array([[0, 3], [6, 0], [0, -5]], np.float32)
        result = combine(vectors, [0, 0, 1], [3, 4, 2])
        np.testing.assert_allclose(result, [[0.8, 0.6], [0, -1]])
        with self.assertRaises(ValueError):
            normalize(np.array([[0, 0]]))

    def test_actual_tick_only(self):
        clip = dict(clipId="a", durationMs=2000, startMs=100)
        manifest = dict(**clip, stepMs=100, ptsUs=list(range(100000, 2100000, 100000)))
        self.assertEqual(frame_ids(clip, manifest), ["a:0", "a:1000"])
        for bad in (1100001, 1000000):
            manifest["ptsUs"][10] = bad
            with self.assertRaises(ValueError):
                frame_ids(clip, manifest)

    def test_saved_rows_against_six_snapshots_and_three_clips(self):
        clips = read(ROOT / "stimuli/clips.json")
        texts, commits = corpus(clips)
        self.assertEqual(len(commits), 6)
        self.assertEqual(read(OUT / "metrics.json")["commits"], commits)
        keys = [f"{clip['clipId']}:{i}" for clip in clips for i in range(0, 300000, 1000)]
        self.assertEqual(len(keys), 900)
        for name, ids in [("frames", keys), ("texts", list(texts))]:
            meta = read(OUT / f"{name}.json")
            self.assertEqual(meta["ids"], ids)
            self.assertEqual(meta["dim"], 768)
            arr = np.fromfile(OUT / f"{name}.f32", "<f4").reshape(len(ids), 768)
            np.testing.assert_allclose(np.linalg.norm(arr, axis=1), 1, atol=1e-5)
            self.assertGreater(np.linalg.norm(arr[0] - arr[-1]), 0.01)


if __name__ == "__main__":
    unittest.main()
