import unittest
from measure import replicate, summary


class MeasureTest(unittest.TestCase):
    def test_replication_preserves_groups_within_copies_only(self):
        pool = [dict(id='a', text='A', experienceId='same'), dict(id='b', text='B', experienceId='same')]
        words = {'passages': {'a': ['A'], 'b': ['B']}}
        images = {'a': [0, 1], 'b': [1, 0]}
        result = replicate(pool, words, images, 4)
        self.assertEqual(len(pool), 2)
        self.assertEqual(len({e['id'] for e in result}), 8)
        self.assertEqual(len({e['experienceId'] for e in result}), 4)
        for i in range(0, 8, 2):
            self.assertEqual(result[i]['experienceId'], result[i + 1]['experienceId'])
            self.assertEqual(words['passages'][result[i]['id']], ['A'])
            self.assertIs(images[result[i]['id']], images['a'])
        with self.assertRaises(ValueError):
            replicate(pool, words, images, 0)

    def test_percentiles(self):
        self.assertEqual(summary(list(range(101))), [50, 95])


if __name__ == '__main__':
    unittest.main()
