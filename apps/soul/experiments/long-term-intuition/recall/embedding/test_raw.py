import unittest
import numpy as np

from raw import best, lookup, score_point, select, visual_scores
from semantic import key, reversed_query, split_tokens


class TestEmbedding(unittest.TestCase):
    def test_complete_windows(self):
        for n in (1, 507, 508, 509, 2048):
            prefix = [0, 4, 6]
            body = list(range(n))
            parts = list(split_tokens(prefix + body + [2], prefix))
            self.assertTrue(all(len(p) <= 512 and p[:3] == prefix and p[-1] == 2 for p, _ in parts))
            self.assertEqual([v for p, _ in parts for v in p[3:-1]], body)
            self.assertEqual(sum(count for _, count in parts), n)

    def test_same_experience_max_and_ties(self):
        indices, offsets = best(np.array([0.1, 0.2, 0.3, 0.3]), np.array([0, 2, 4]))
        self.assertEqual(indices.tolist(), [1, 2])
        self.assertEqual(offsets, [1, 0])

    def test_common_set(self):
        row = dict(experienceId='a', A=['x'], B=['b'], C=['c'], D=['d'])
        missing = {**row, 'experienceId': 'b', 'D': []}
        kept, excluded = select([row, missing])
        self.assertEqual(kept, [row])
        self.assertEqual(excluded[0]['missing'], ['D'])
        with self.assertRaises(ValueError):
            select([row, row])

    def test_inconsistent_cache(self):
        with self.assertRaises(ValueError):
            lookup(['a', 'a'], np.eye(2))
        with self.assertRaises(ValueError):
            lookup(['a'], np.zeros((1, 2)))

    def test_reverse(self):
        row = dict(text='［1秒前／配信者］a\n［今／チャッピー］b', events=[{}, {}])
        self.assertEqual(reversed_query(row), '［1秒前／チャッピー］b\n［今／配信者］a')

    def setUp(self):
        self.screen = dict(speaker='screen', missing=False, fromMs=0, endMs=1000, change=1)
        self.originals = np.eye(2), np.array([0, 2])
        self.frames = {'x:0': np.array([1., 0.]), 'x:1000': np.array([0., 1.])}

    def test_same_fragment_and_reverse_frames(self):
        for frames, index in ((self.frames, 1), (dict(zip(self.frames, reversed(self.frames.values()))), 0)):
            self.assertEqual(visual_scores(self.screen, 1000, 'x', frames, self.originals),
                             [dict(before=0., after=1., index=index)])
        self.assertIsNone(visual_scores(dict(missing=True), 1000, 'x', {}, self.originals))
        for time in (999, 30000):
            with self.assertRaises(ValueError):
                visual_scores(self.screen, time, 'x', self.frames, self.originals)

    def test_future_rows_are_irrelevant(self):
        inputs = {k: dict(text='x', events=[dict(availableMs=1000)]) for k in ('I', 'II', 'III')}
        inputs['IV'] = dict(events=[self.screen])
        point = dict(pointId='x:0', availableMs=1000, inputs=inputs)
        passages = {k: self.originals for k in 'ABCD'}
        vectors = {key('query', 'x'): np.array([1., 0.])}
        def score():
            return score_point(point, 'x', vectors, passages, self.frames, self.originals)
        first = score()
        self.frames['x:2000'] = np.array([1., 0.])
        vectors[key('query', 'future')] = np.array([0., 1.])
        self.assertEqual(score(), first)
        inputs['I']['events'][0]['availableMs'] = 1001
        with self.assertRaises(ValueError):
            score()


if __name__ == '__main__':
    unittest.main()
