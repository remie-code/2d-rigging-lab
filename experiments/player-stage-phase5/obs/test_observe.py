"""Offline. All pictures are synthetic, and no libobs/D3D entry point is run."""
from contextlib import nullcontext
from io import BytesIO
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

import numpy as np
from PIL import Image

import observe as obs


def args(phase="first"):
    return ["--watch", str(uuid4()), phase, str(uuid4())]


def fixture():
    # 360 source columns map to exactly 182 destination columns. Include a
    # transparent stripe, a straight-alpha contour and a fully opaque stripe.
    raw = np.zeros(obs.NATIVE, np.uint8)
    raw[:, 360:720] = (220, 130, 46, 128)
    raw[:, 720:] = (123, 112, 86, 255)
    pairs = {}
    for mode in (3, 4):
        native = raw.copy()
        if mode == 3:
            native[:, 360:720] = (110, 65, 23, 128)
        black = native.copy()
        black[:, :, 3] = 255
        white = black.copy()
        white[:, :360] = 255
        white[:, 360:720] = (237, 192, 150, 255) if mode == 3 else (255, 255, 173, 255)
        placed = np.zeros(obs.CANVAS, np.uint8)
        placed[143:790, 200:382] = native[0, 360]
        placed[143:790, 382:564] = native[0, 720]
        pairs[mode] = dict(native=native, placed=placed, black=black, white=white)
    return raw, pairs


class IsolationTest(unittest.TestCase):
    def test_rejects_normal_sender_uuid_aliases_and_bad_phase_before_native_load(self):
        valid = args()
        self.assertEqual(obs.options(valid), tuple(valid[1:]))
        for wrong in ["tracking-default", "RiggingLab-Stage-tracking-default", "../", valid[1].upper(),
                      "00000000-0000-1000-8000-000000000000", "{" + valid[1] + "}", valid[1]]:
            with self.assertRaises(ValueError):
                obs.prepare([*valid[:3], wrong])
        for wrong in [[], valid[:-1], [*valid, "extra"], ["--run", *valid[1:]],
                      ["--watch", "../", "first", valid[3]], [*valid[:2], "second", valid[3]]]:
            with self.assertRaises(ValueError):
                obs.prepare(wrong)
        with self.assertRaises(ValueError):
            with obs.receivers(None, "RiggingLab-Stage-tracking-default", "first"):
                self.fail("unexpected native receiver")

    def test_invalid_cli_is_silent_and_nonzero(self):
        result = subprocess.run([sys.executable, "-B", obs.__file__, "--watch", "..", "first", "bad"],
                                capture_output=True, timeout=20)
        self.assertEqual((result.returncode, result.stdout, result.stderr), (1, b"", b""))

    def test_indirect_paths_rejected(self):
        path = Path(obs.__file__).absolute()
        with patch.object(Path, "resolve", return_value=path.with_suffix(".other")):
            with self.assertRaisesRegex(ValueError, "alias"):
                obs.direct(path, False)
        fake = Mock(st_mode=0, st_file_attributes=obs.stat.FILE_ATTRIBUTE_REPARSE_POINT)
        with patch.object(Path, "lstat", return_value=fake):
            with self.assertRaisesRegex(ValueError, "indirect"):
                obs.direct(path, False)
        with self.assertRaisesRegex(ValueError, "path"):
            obs.direct(path / "..")

    def test_native_boundary_only_uses_scoped_sender_and_known_modes(self):
        import render
        lib = Mock()
        lib.obs_get_version_string.return_value = b"33.0.3"
        config = {"compositemode": {"choices": {"Default": 3, "Premultiplied Alpha": 4}},
                  "tickspeedlimit": {"default": 100}}
        sender = "RiggingLab-Stage-test-" + args()[3]
        with (patch.object(render, "host", return_value=nullcontext((lib, False))),
              patch.object(render, "bind_draw"), patch.object(obs, "record"),
              patch.object(render, "settings", return_value=config) as settings,
              patch.object(render, "receiver", side_effect=[nullcontext(30), nullcontext(40)]) as create,
              patch.object(render, "capture") as capture):
            with obs.receivers(None, sender, "first") as receive:
                receive(4)
            settings.assert_called_once_with(lib, sender)
            self.assertEqual([c.args for c in create.call_args_list],
                             [(lib, sender, 3, 100), (lib, sender, 4, 100)])
            capture.assert_called_once_with(lib, 40, obs.SCALE)


class ProtocolTest(unittest.TestCase):
    def exercise(self, phase, lines, samples, timeout=False):
        self.messages, self.records = [], {}
        frame = np.array([25], np.uint8)
        pair = {3: {"native": frame}, 4: {"native": frame}}
        with (patch.object(obs, "prepare", return_value=(None, None, phase, "dummy")),
              patch.object(obs, "receivers", return_value=nullcontext(None)),
              patch.object(obs, "original", side_effect=[np.array([x], np.uint8) for x in samples]),
              patch.object(obs, "acquire", return_value=pair, side_effect=TimeoutError if timeout else None),
              patch.object(obs, "save"), patch.object(os, "chdir"), patch.dict(os.environ),
              patch.object(obs, "record", side_effect=lambda _, name, data: self.records.update({name: data}))):
            obs.observe([], lines, self.messages.append)

    def test_first_and_restart_exact_messages(self):
        for phase, values in [("first", [1, 1, 2, 2, 1, 1]), ("restart", [1, 1])]:
            labels = list(obs.LABELS[phase])
            self.exercise(phase, [x + "\n" for x in labels + ["quit"]], values)
            self.assertEqual(self.messages, [{"ready": True}] + [{"captured": x} for x in labels] +
                             [{"complete": labels}])
            self.assertEqual(self.records["complete"]["labels"], labels)

    def test_never_completes_an_unstable_stale_missing_or_short_run(self):
        full = ["2d", "3d", "return", "quit"]
        for lines, values in [([], []), (["quit"], []), (["3d"], []), (["2d", "quit"], [1, 1]),
                              (full, [1, 2]), (full, [1, 1, 1]), (full, [1, 1, 2, 3]),
                              (full, [1, 1, 2, 2, 3]), (full, [1, 1, 2, 2, 1, 2])]:
            with self.assertRaises(ValueError):
                self.exercise("first", lines, values)
            self.assertIn("incomplete", self.records)
            self.assertNotIn("complete", self.records)
            self.assertFalse(any("complete" in row for row in self.messages))
        with self.assertRaises(ValueError):
            self.exercise("restart", full, [1, 1])

    def test_timeout_retains_poll_counts_without_emitting_progress(self):
        with self.assertRaises(TimeoutError):
            self.exercise("first", ["2d"], [1], True)
        self.assertEqual(self.messages, [{"ready": True}])
        self.assertEqual(self.records["timeout"]["label"], "2d")
        self.assertIn("incomplete", self.records)


class ComparisonTest(unittest.TestCase):
    def test_mode3_must_be_exact_and_placement_must_be_in_bounds(self):
        raw, pair = fixture()
        result = obs.analyze(raw, pair, obs.SCALE)
        self.assertTrue(all(obs.checks(result).values()))
        self.assertGreater(result["4"]["black"]["partial"]["over2"], 0)
        result["3"]["white"]["partial"]["max"] = 1
        result["4"]["placement"]["outsideNonzero"] = 1
        result["3"]["placement"]["over2"] = 1
        result["4"]["black"]["nativeCompositeOver1"] = 1
        verdict = obs.checks(result)
        for key in ("straight-white", "placement-4", "placement-3", "background-4-black"):
            self.assertFalse(verdict[key])

    def test_full_restart_synthetic_readback_exclusive_output_and_lossless_png(self):
        raw, pairs = fixture()
        argv = args("restart")
        # Private generated images exist only in this test's isolated directory.
        local = obs.REPO / "apps/runtime-player/local"
        for path in (local, local / "Phase5"):
            obs.direct(path.parent)
            path.mkdir(exist_ok=True)
            obs.direct(path)
        with TemporaryDirectory(dir=local / "Phase5", prefix="obs-test-") as tmp, patch.object(obs, "ROOT", Path(tmp)):
            trial = Path(tmp) / argv[1] / "restart"
            source = trial / "receiver"
            source.mkdir(parents=True)
            for name in ["2d", "2d-after"]:
                (source / (name + ".rgba")).write_bytes(raw.tobytes())
            messages = []
            with (patch.object(obs, "receivers", return_value=nullcontext(pairs.get)) as opened,
                  patch.object(os, "chdir"), patch.dict(os.environ)):
                obs.observe(argv, ["2d", "quit"], messages.append)
                self.assertEqual(opened.call_args.args[1], "RiggingLab-Stage-test-" + argv[3])
                with self.assertRaises(FileExistsError):
                    obs.observe(argv, [], messages.append)
                opened.assert_called_once()
            folder = trial / "obs"
            evidence = json.loads((folder / "2d.json").read_text())
            self.assertTrue(all(evidence["checks"].values()))
            self.assertEqual(len(evidence["sha256"]), 10)
            self.assertEqual(messages, [{"ready": True}, {"captured": "2d"}, {"complete": ["2d"]}])
            for bg in ("black", "white"):
                data = (folder / "png" / ("2d-3-" + bg + ".png")).read_bytes()
                with Image.open(BytesIO(data)) as image:
                    self.assertEqual(image.tobytes(), pairs[3][bg].tobytes())
            self.assertTrue(json.loads((folder / "complete.json").read_text())["sourceRechecked"])
