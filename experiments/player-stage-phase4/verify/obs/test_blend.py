import json
import unittest
from unittest.mock import Mock, mock_open, patch
from uuid import uuid4

import numpy as np

import run
import render
from blend import analyze, reference
from compare import CANVAS, NATIVE


def fixture():
    raw = np.zeros(NATIVE, np.uint8)
    raw[1:4, 1:4] = (220, 130, 46, 128)
    raw[2, 2] = (123, 112, 86, 255)
    pairs = {}
    for mode in (3, 4):
        native = raw.copy()
        if mode == 3:
            native[raw[:, :, 3] == 128, :3] = (110, 65, 23)
        black = native.copy()
        black[:, :, 3] = 255
        white = black.copy()
        white[raw[:, :, 3] == 0] = 255
        white[raw[:, :, 3] == 128, :3] = (237, 192, 150) if mode == 3 else (255, 255, 173)
        pairs[mode] = dict(native=native, placed=np.zeros(CANVAS, np.uint8), black=black, white=white)
    return raw, pairs


class BlendTest(unittest.TestCase):
    def test_compare_both_modes_on_both_backgrounds(self):
        raw, pairs = fixture()
        result = analyze(raw, pairs, (0.505556, 0.505729))
        json.dumps(result)
        for mode in ("3", "4"):
            for bg in ("black", "white"):
                stats = result[mode][bg]
                self.assertEqual(stats["alphaNot255"], 0)
                self.assertEqual(stats["nativeCompositeOver1"], 0)
                self.assertEqual(stats["transparent"]["max"] + stats["opaque"]["max"], 0)
                self.assertEqual(stats["partial"]["over2"], 0 if mode == "3" else 8)
                self.assertEqual(stats["contour"], stats["partial"])
        self.assertEqual(result["4"]["black"]["partial"]["max"], 110)
        self.assertEqual(result["4"]["white"]["partial"]["max"], 63)
        self.assertGreater(result["3"]["placement"]["over2"], 0)

    def test_waits_for_both_and_distinguishes_stale(self):
        raw, pairs = fixture()
        old = np.full(NATIVE, 70, np.uint8)
        wrong = raw.copy()
        wrong[2, 2, 0] = 19
        first = iter([None, {"native": old}, {"native": wrong}, pairs[3]])
        second = iter([{"native": np.zeros_like(raw)}, pairs[4], pairs[4], pairs[4]])
        counts = {3: {}, 4: {}}
        frames = run.acquire(raw, {3: old}, lambda m: next(first if m == 3 else second), counts)
        self.assertIs(frames[3], pairs[3])
        self.assertEqual(counts[3], {"noSize": 1, "previous": 1, "other": 1, "matched": 1})
        self.assertEqual(counts[4], {"empty": 1, "matched": 3})

    def test_rejects_missing_incomplete_and_timed_out(self):
        raw, pairs = fixture()
        with self.assertRaises(ValueError):
            reference(np.zeros_like(raw))
        with self.assertRaises(TimeoutError):
            run.acquire(raw, {}, pairs.get, {3: {}, 4: {}}, timeout=0)
        with self.assertRaises(ValueError):
            run.watch(["3d"], None, None, None, None, None)
        with self.assertRaises(ValueError):
            run.watch([], None, None, None, None, None)

    def test_protocol_requires_post_capture_match(self):
        raw, pairs = fixture()
        changed = raw.copy()
        changed[4, 4] = 255
        with (patch.object(run, "original", side_effect=[raw, changed]),
              patch.object(run, "analyze", return_value={}),
              patch.object(run, "record"), patch("pathlib.Path.open", mock_open())):
            with self.assertRaisesRegex(ValueError, "Unstable"):
                run.watch(["2d", "quit"], None, run.ROOT, None, pairs.get, lambda _: None)

    def test_full_sequence_checks_each_before_and_after(self):
        first = np.array([11], np.uint8)
        three = np.array([22], np.uint8)
        frames = {mode: {"native": first} for mode in (3, 4)}
        with (patch.object(run, "original", side_effect=[first, first, three, three, first, first]) as raw,
              patch.object(run, "acquire", return_value=frames),
              patch.object(run, "analyze", return_value={}),
              patch.object(run, "record"), patch("pathlib.Path.open", mock_open())):
            labels = run.watch(["2d", "3d", "return", "quit"], None, run.ROOT, None, None, lambda _: None)
        self.assertEqual(labels, ["2d", "3d", "return"])
        self.assertEqual([call.args[1] for call in raw.call_args_list],
                         ["2d", "2d-after", "3d", "3d-after", "return", "return-after"])

    def test_options_only_accept_expected_id_and_geometry(self):
        uid = str(uuid4())
        self.assertEqual(run.options(["--watch", uid])[0], uid)
        for args in ([], ["--watch", "../"], ["--watch", uid, "1", "1"], ["--run", uid]):
            with self.assertRaises(ValueError):
                run.options(args)

    def test_placement_uses_the_same_frozen_texture(self):
        lib = Mock()
        lib.obs_source_get_width.return_value = 1080
        lib.obs_source_get_height.return_value = 1280
        lib.gs_texrender_get_texture.side_effect = [101, 102, 103, 104]
        lib.gs_effect_loop.side_effect = [True, False]
        with patch.object(render, "readback", side_effect=lambda _, texture, shape: texture):
            result = render.capture(lib, 55, (0.505556, 0.505729))
        self.assertEqual(result, {"native": 101, "placed": 102, "black": 103, "white": 104})
        lib.gs_draw_sprite.assert_called_once_with(101, 0, 1080, 1280)
        lib.gs_enable_blending.assert_called_once_with(False)
        calls = [call[0] for call in lib.method_calls]
        self.assertEqual([name for name in calls if name in {
            "gs_enable_blending", "gs_draw_sprite", "gs_blend_state_push",
            "gs_blend_state_pop", "obs_source_video_render"}],
            ["gs_blend_state_push", "obs_source_video_render",
             "gs_blend_state_push", "gs_enable_blending", "gs_draw_sprite", "gs_blend_state_pop",
             "obs_source_video_render", "obs_source_video_render", "gs_blend_state_pop"])
        self.assertEqual(lib.obs_source_video_render.call_count, 3)
        self.assertEqual(lib.gs_texrender_destroy.call_count, 4)
        lib.obs_leave_graphics.assert_called_once()

    def test_no_size_and_failed_render_release_graphics(self):
        lib = Mock()
        lib.obs_source_get_width.return_value = 0
        self.assertIsNone(render.capture(lib, 55, (1, 1)))
        lib.obs_source_get_width.return_value = 1080
        lib.obs_source_get_height.return_value = 1280
        lib.obs_source_video_render.side_effect = RuntimeError()
        with self.assertRaises(RuntimeError):
            render.capture(lib, 55, (1, 1))
        self.assertEqual(lib.obs_leave_graphics.call_count, 2)
        lib.gs_texrender_end.assert_called_once()
        lib.gs_texrender_destroy.assert_called_once()
