import unittest

import numpy as np

from run import compare, convert, marker_state, reference


class PixelTest(unittest.TestCase):
    def setUp(self):
        self.straight = np.array([[[50, 30, 5, 0], [255, 128, 0, 128], [10, 20, 60, 255]]], np.uint8)
        self.premul = np.array([[[0, 0, 0, 0], [128, 64, 0, 128], [10, 20, 60, 255]]], np.uint8)

    def test_conversion(self):
        np.testing.assert_array_equal(convert(self.straight, False), self.premul)
        np.testing.assert_array_equal(convert(self.premul, True)[0, 0], [0, 0, 0, 0])
        with self.assertRaises(ValueError):
            convert(self.straight, True)

    def test_premultiplied_roundtrip(self):
        a, color = np.tril_indices(256)
        image = np.stack([color, color, color, a], axis=1).astype(np.uint8)[None, :, :]
        np.testing.assert_array_equal(convert(convert(image, True), False), image)

    def test_encoded(self):
        for data, premultiplied in [(self.straight, False), (self.premul, True)]:
            expected = reference(data, premultiplied, 1, False)
            np.testing.assert_array_equal(expected[0, 1], [255, 191, 127])
            np.testing.assert_array_equal(expected[0, 0], [255, 255, 255])
            np.testing.assert_array_equal(reference(data, premultiplied, 0, False)[0, 1], [128, 64, 0])

    def test_linear(self):
        np.testing.assert_array_equal(reference(self.straight, False, 0, True)[0, 1], [188, 93, 0])
        np.testing.assert_array_equal(reference(self.premul, True, 1, True)[0, 1], [255, 204, 187])

    def test_stale_frame(self):
        expected = reference(self.straight, False, 0, False)
        with self.assertRaises(ValueError):
            compare(self.straight, expected, None)
        with self.assertRaises(ValueError):
            compare(self.straight, expected, self.straight[:, :2])
        result = compare(self.straight, expected, np.zeros_like(self.straight))
        self.assertEqual(result["over2"], 2)
        self.assertEqual(result["partialMeanMaxRGB"], 128)
        self.assertEqual(result["opaqueOver2"], 1)
        self.assertEqual(result["alphaNot255"], 3)

    def test_both_markers(self):
        image = np.zeros((16, 16, 4), np.uint8)
        colors = np.array([[32, 97, 215], [200, 201, 17]])
        self.assertEqual(marker_state(image, colors), (False, False))
        image[:8, :8, :3] = colors[0]
        self.assertEqual(marker_state(image, colors), (False, True))
        image[-8:, -8:, :3] = colors[1]
        self.assertEqual(marker_state(image, colors), (True, False))
        self.assertEqual(marker_state(image[::-1], colors), (False, False))


if __name__ == "__main__":
    unittest.main()
