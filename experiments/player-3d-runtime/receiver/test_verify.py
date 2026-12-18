import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

import verify


class ReceiverTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)
        self.reference = self.directory / "unity.png"
        self.frame = Image.new("RGBA", (2, 2))
        self.frame.putdata([(0, 0, 0, 0), (255, 0, 0, 128), (0, 0, 255, 255), (0, 255, 0, 255)])
        self.frame.save(self.reference)
        self.meta = {"name": "RiggingLab-W1-Remie3D", "width": 2, "height": 2}

    def run_probe(self, data):
        def mock_run(command, **options):
            self.assertEqual(command[1:3], ["receive", "RiggingLab-W1-Remie3D"])
            self.assertEqual(command[4], "1200")
            command[3].write_bytes(data)
            stdout = "connected\n" + json.dumps(self.meta) + "\n"
            return subprocess.CompletedProcess(command, 0, stdout, "")

        with patch("verify.subprocess.run", side_effect=mock_run):
            return verify.verify(self.reference, self.directory, 1200)

    def test_straight_rgba(self):
        report = self.run_probe(self.frame.tobytes())
        self.assertTrue(report["pass"])
        self.assertEqual(report["alpha"], {"transparent": 1, "partial": 1, "opaque": 2})
        for color, pixel in [("black", (128, 0, 0)), ("white", (255, 127, 127))]:
            with Image.open(self.directory / f"received-{color}.png") as image:
                self.assertEqual(image.getpixel((1, 0)), pixel)
            self.assertEqual(report[color]["differentPixels"], 0)

    def test_vertical_flip(self):
        report = self.run_probe(self.frame.transpose(Image.Transpose.FLIP_TOP_BOTTOM).tobytes())
        self.assertFalse(report["pass"])
        self.assertEqual(report["flippedVertically"]["differentPixels"], 0)
        self.assertEqual(report["direct"]["differentPixels"], 4)

    def test_alpha_only_error(self):
        self.frame.putpixel((1, 0), (255, 0, 0, 255))
        report = self.run_probe(self.frame.tobytes())
        self.assertFalse(report["pass"])
        self.assertEqual(report["direct"]["maxError"], [0, 0, 0, 127])
        self.assertEqual(report["white"]["differentPixels"], 1)

    def test_rgb_only_error_even_if_alpha_is_unchanged(self):
        self.frame.putpixel((0, 1), (255, 0, 0, 255))
        report = self.run_probe(self.frame.tobytes())
        self.assertFalse(report["pass"])
        self.assertEqual(report["direct"]["maxError"], [255, 0, 255, 0])

    def test_symmetric_reference_cannot_prove_orientation(self):
        self.frame.putdata([(0, 0, 0, 0), (255, 255, 255, 255)] * 2)
        self.frame.save(self.reference)
        self.assertFalse(self.run_probe(self.frame.tobytes())["pass"])

    def test_opaque_reference_does_not_prove_transparency(self):
        self.frame.putalpha(255)
        self.frame.save(self.reference)
        self.assertFalse(self.run_probe(self.frame.tobytes())["pass"])

    def test_reject_truncated_data_or_wrong_sender(self):
        with self.assertRaisesRegex(ValueError, "byte count"):
            self.run_probe(self.frame.tobytes()[:-1])
        self.meta["name"] = "another sender"
        with self.assertRaisesRegex(ValueError, "sender"):
            self.run_probe(self.frame.tobytes())

    def test_failed_probe_cannot_reuse_a_previous_frame(self):
        self.run_probe(self.frame.tobytes())
        failed = subprocess.CompletedProcess([], 1, json.dumps(self.meta), "timeout")
        with patch("verify.subprocess.run", return_value=failed), self.assertRaises(subprocess.CalledProcessError):
            verify.verify(self.reference, self.directory, 1200)


if __name__ == "__main__":
    unittest.main()
