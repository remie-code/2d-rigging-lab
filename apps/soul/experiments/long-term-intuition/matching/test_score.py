from collections import defaultdict
import unittest

import numpy as np
from score import WordIndex, distribution, fused, key, match, select, standardize


class ScoreTest(unittest.TestCase):
    def test_word_overlap_and_empty(self):
        index = WordIndex([['青', '空'], ['青'], []])
        np.testing.assert_allclose(index.f1(['空']), [2 / 3, 0, 0])
        np.testing.assert_allclose(index.f1([]), np.zeros(3))
        empty = np.array([])
        self.assertEqual(select([], empty, empty), [])
        zero = np.zeros(3)
        self.assertEqual(select([{}] * 3, zero, zero, lexical=True), [])
        self.assertEqual(distribution(empty), {'mean': 0, 'std': 0})
        np.testing.assert_array_equal(standardize(np.ones(2), distribution(zero)), [0, 0])

    def test_repeated_mentions_do_not_occupy_every_slot(self):
        pool = [dict(id=i, experienceId='A' if i < 8 else str(i)) for i in range(10)]
        raw = np.arange(10, 0, -1)
        self.assertEqual([c['id'] for c in select(pool, raw, raw, limit=2)], [0, 1, 2, 8])

    def test_fusion_reselects_under_earlier_distribution(self):
        pool = [dict(id=i, experienceId=i) for i in range(2)]
        raw = dict(visual=np.array([0., 0.6]), semantic=np.array([0.9, 0.]))
        stats = dict(visual=dict(mean=0, std=1), semantic=dict(mean=0, std=1))
        self.assertEqual(fused(pool, raw, stats)[0]['id'], 0)
        stats['visual']['std'] = 0.25
        result = fused(pool, raw, stats)[0]
        self.assertEqual(result['id'], 1)
        self.assertEqual(result['score'], 1.2)

    def test_changing_future_queries_frames_and_other_snapshot_has_no_effect(self):
        items = [dict(id=str(i), experienceId=str(i), text=str(i)) for i in range(3)]
        queries = [dict(speaker='you', text=str(i), startMs=ms - 50, endMs=ms - 20, availableMs=ms)
                   for i, ms in enumerate([999, 1300])]
        m = dict(clipId='a', speech=queries, durationMs=2000)
        widgets = [np.array(x) for x in [[1., 0.], [0., 1.], [-1., 0.]]]
        v = {str(i): x for i, x in enumerate(widgets)}
        e5 = {key(role, k): x for role in ['query', 'passage'] for k, x in v.items()}
        frames = {'a:0': v['0'], 'a:1000': v['1']}
        words = dict(passages={k: [k] for k in v}, queries={'a': [['0'], ['1']]})
        baseline = {}

        def run(pool, older):
            return match(pool, 'moment', m, words, e5, frames, v, baseline, older, defaultdict(list))

        prior = run(items[:2], True)
        frames['a:1000'] = v['2']
        queries[1]['text'] = '2'
        words['queries']['a'][1] = ['2']
        self.assertEqual(prior[:4], run(items[:2], True)[:4])
        self.assertEqual((prior[3]['timeMs'], prior[3]['frameMs']), (999, 0))
        latest = run(items, False)
        self.assertEqual(prior[3]['stats'], latest[3]['earlierStats'])
        self.assertNotEqual(prior[3]['stats'], latest[3]['stats'])
        self.assertNotIn('2', [c['id'] for c in prior[0]['candidates']])
        self.assertIn('earlierCandidates', latest[3])
        queries[0]['availableMs'] = 200
        with self.assertRaises(ValueError):
            run(items, False)


if __name__ == '__main__':
    unittest.main()
