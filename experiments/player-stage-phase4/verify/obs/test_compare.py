import json
import unittest

import numpy as np

from compare import CANVAS, NATIVE, compare


class SceneTwoTest(unittest.TestCase):
    def setUp(self):
        self.native = np.zeros(NATIVE, np.uint8)
        self.placed = np.zeros(CANVAS, np.uint8)
        # A step between source columns 539 and 540 lands between output
        # columns 272 and 273. The lower edge is already present at source.
        self.native[:, 540:] = (90, 70, 30, 128)
        self.placed[143:790, 291:564] = (90, 70, 30, 128)

    def test_position_transparency_and_source_edges(self):
        result = compare(self.native, self.placed)
        json.dumps(result)
        self.assertEqual(result["native"]["touchLTRB"], [False, True, True, True])
        self.assertEqual(result["placed"]["touchLTRB"], [False] * 4)
        self.assertEqual(result["placed"]["bboxLTRB"], [291, 143, 564, 790])
        self.assertEqual(result["placed"]["partial"], 273 * 647)
        self.assertEqual(result["placed"]["transparent"], 1920 * 1080 - 273 * 647)
        self.assertEqual(result["maxRGB"] + result["maxAlpha"] + result["outsideNonzero"], 0)

    def test_interpolated_pixel(self):
        # The top-left sample uses ~0.489 of column 1 and ~0.489 of row 1.
        self.native[:2, :2] = (0, 0, 0, 255)
        self.native[:2, 1, 0] = 200
        self.native[1, :2, 1] = 100
        self.placed[143, 18] = (98, 49, 0, 255)
        self.assertEqual(compare(self.native, self.placed)["over2"], 0)

    def test_clipping_and_stray_color(self):
        self.placed[143:790, 563] = 0
        self.placed[790, 563] = (255, 0, 0, 0)
        result = compare(self.native, self.placed)
        self.assertEqual(result["outsideNonzero"], 1)
        self.assertEqual(result["over2"], 647)
        self.assertEqual(result["maxAlpha"], 128)
        self.assertEqual(result["placed"]["rgbAboveAlpha"], 1)

    def test_empty_and_opaque_are_distinguishable(self):
        self.native[:] = 0
        self.placed[:, :, 3] = 255
        result = compare(self.native, self.placed)
        self.assertIsNone(result["native"]["bboxLTRB"])
        self.assertEqual(result["placed"]["opaque"], 1920 * 1080)
        self.assertEqual(result["maxAlpha"], 255)

    def test_missing_invalid_or_changed_inputs(self):
        for native, placed in ((None, self.placed), (self.native[:-1], self.placed),
                               (self.native, self.placed.view(np.int8))):
            with self.assertRaises(ValueError):
                compare(native, placed)
        with self.assertRaises(ValueError):
            compare(self.native, self.placed, (1, 1))
