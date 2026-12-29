import hashlib
import json
from pathlib import Path
import tempfile
from threading import Event
import unittest
from unittest.mock import MagicMock, Mock, patch

import numpy as np

from diary_index import DiaryIndex, StaleSource, diary_date, digest, persist
from ruri_worker import Ruri, commands, serve


class Encoder:
    device = "cpu"
    version = "model-v1"
    dim = 3

    def __init__(self):
        self.calls = []

    def encode(self, texts, *, query):
        assert query is False
        self.calls.append(texts)
        return np.eye(3, dtype=np.float32)[[len(t) % 3 for t in texts]]


class DiaryTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.cache = self.root / "cache"
        self.role = self.root / "memories" / "first"
        (self.role / ".git").mkdir(parents=True)
        self.encoder = Encoder()
        self.index = DiaryIndex(self.cache, self.encoder)

    def write(self, text, path="topic/2026/12/2026-12-23-2.md", root=None):
        target = (root or self.role) / path
        target.parent.mkdir(parents=True, exist_ok=True)
        raw = text.encode("utf-8")
        target.write_bytes(raw)
        blob = hashlib.sha1(f"blob {len(raw)}\0".encode() + raw).hexdigest()
        return dict(path=path, object=blob)

    def refresh(self, *files):
        return self.index.refresh("first", self.role, files)

    def test_dates_exact_excerpt_scope_and_sentence_boundaries(self):
        body = ("\ufeff# 見出し\r\n\r\n「風！」と聞こえた。 次の音。\r\n\r\n単独。\r\n"
                "- 写真 [photo:abc] 一。二。\r\n朝。\r\n夜。　星。月。")
        f = self.write(body)
        result = self.refresh(f, self.write("一。二。" * 3, "_map.md"),
                              self.write("一。二。" * 3, "_photos/2026-01-01.md"))
        self.assertEqual(result["fragments"], 2)
        a, b = self.index.fragments.values()
        self.assertEqual(a.date, "2026-12-23")
        self.assertEqual(a.source, f["path"] + "#L3-L8:S1-S6")
        self.assertEqual(b.source, f["path"] + "#L3-L8:S2-S7")
        self.assertEqual(a.excerpt, "「風！」と聞こえた。 次の音。\n\n単独。\n朝。\n夜。　星。")
        self.assertEqual(b.excerpt, "次の音。\n\n単独。\n朝。\n夜。　星。月。")
        self.assertEqual(self.encoder.calls[0], ["「風！」と聞こえた。", "次の音。", "単独。", "朝。", "夜。", "星。", "月。"])
        self.assertEqual((self.role / f["path"]).read_bytes(), body.encode())
        self.assertIsNone(diary_date("2026-02-29.md"))
        self.assertEqual(diary_date("2026-02-28T12-13-14.md"), "2026-02-28")
        self.assertNotIn("次の音".encode(), next(self.cache.iterdir()).read_bytes())

    def test_five_six_seven_same_line_and_file_identity(self):
        a = self.write("同。" * 5)
        b = self.write("別。" * 5, "2026-12-24.md")
        self.assertEqual(self.refresh(a, b)["fragments"], 0)
        self.assertFalse(self.encoder.calls)
        a = self.write("同。" * 6)
        self.assertEqual(self.refresh(a, b)["fragments"], 1)
        old, = self.index.fragments.values()
        a = self.write("同。" * 7)
        b = self.write("同。" * 7, "2026-12-24.md")
        self.assertEqual(self.refresh(a, b)["encoded"], 0)
        first, second, other, _ = self.index.fragments.values()
        self.assertEqual([f.sentenceStart for f in self.index.fragments.values()], [0, 1, 0, 1])
        self.assertEqual(first.revision, second.revision)
        self.assertNotEqual(first.revision, other.revision)
        self.assertNotEqual(first.revision, old.revision)
        self.assertFalse(self.index.current(vars(old)))
        self.assertEqual(len({f.experienceId for f in self.index.fragments.values()}), 4)
        self.assertEqual(second.excerpt, "同。" * 6)
        self.assertEqual(second.source, a["path"] + "#L1-L1:S2-S7")
        self.assertNotEqual(first.fragmentId, second.fragmentId)
        self.assertEqual(len(self.index.vectors), 1)

    def test_paragraph_cache_reprojects_d6_and_encodes_only_missing_sentences(self):
        file = self.write("朝。昼。\n\n夕。\n\n夜。朝。昼。\n\n![写真](image)\n## 章\n翌朝。")
        scope = digest("first", str(self.role))
        version = digest("diary-v1", scope, self.encoder.version)
        old = ["朝。", "昼。", "夜。", "除外された短い日記。"]
        vectors = dict(zip([digest(scope, s) for s in old], self.encoder.encode(old, query=False)))
        persist(self.cache / (scope + ".npz"), version, vectors, self.encoder.dim)
        result = self.refresh(file)
        self.assertEqual((result["encoded"], result["reused"], result["removed"]), (2, 3, 1))
        self.assertEqual(self.encoder.calls[-1], ["夕。", "翌朝。"])
        first, second = self.index.fragments.values()
        self.assertEqual(first.experienceId, digest(digest(scope, file["path"], file["object"]), "0"))
        self.assertEqual(second.excerpt, "昼。\n\n夕。\n\n夜。朝。昼。\n\n翌朝。")
        self.assertEqual(self.refresh(file)["encoded"], 0)

    def test_add_change_delete_duplicate_and_restart(self):
        a = self.write("朝。夜。朝。夜。朝。夜。")
        self.assertEqual(self.refresh(a)["encoded"], 2)
        old = next(iter(self.index.fragments.values()))
        self.assertTrue(self.index.current(vars(old)))
        b = self.write("朝。昼。朝。昼。朝。昼。", "2026-12-24.md")
        added = self.refresh(a, b)
        self.assertEqual((added["encoded"], added["reused"]), (1, 2))
        self.index = DiaryIndex(self.cache, self.encoder)
        self.assertEqual(self.refresh(a, b)["encoded"], 0)
        self.assertTrue(self.index.current(vars(old)))
        changed = self.write("夕。夜。夕。夜。夕。夜。")
        outcome = self.refresh(changed, b)
        self.assertEqual((outcome["encoded"], outcome["removed"]), (1, 0))
        now = next(iter(self.index.fragments.values()))
        self.assertNotEqual(old.experienceId, now.experienceId)
        self.assertNotEqual(old.revision, now.revision)
        self.assertFalse(self.index.current(vars(old)))
        (self.role / b["path"]).unlink()
        self.assertEqual(self.refresh(changed)["removed"], 2)
        self.assertEqual(self.refresh()["removed"], 2)
        self.index = DiaryIndex(self.cache, self.encoder)
        self.assertEqual(self.refresh()["fragments"], 0)
        self.assertFalse(self.index.current(vars(now)))
        self.assertEqual(self.encoder.calls, [["朝。", "夜。"], ["昼。"], ["夕。"]])

    def test_separate_roles_and_placements(self):
        f = self.write("春。夏。春。夏。春。夏。")
        self.refresh(f)
        first = next(iter(self.index.fragments.values()))
        for base, name in (("memories", "second"), ("other", "first")):
            root = self.root / base / name
            (root / ".git").mkdir(parents=True)
            self.write("春。夏。春。夏。春。夏。", root=root)
            self.assertEqual(self.index.refresh(name, root, [f])["encoded"], 2)
            self.assertFalse(self.index.current(vars(first)))
        self.assertEqual(len(list(self.cache.glob("*.npz"))), 3)
        with self.assertRaises(StaleSource):
            self.index.refresh("first", self.role.parent / "second", [f])
        with self.assertRaises(StaleSource):
            DiaryIndex(self.role, self.encoder).refresh("first", self.role, [f])

    def test_corruption_and_model_changes_rebuild(self):
        f = self.write("春。夏。春。夏。春。夏。")
        self.refresh(f)
        path = next(self.cache.iterdir())
        for invalid in (b"bad", path.read_bytes()[:100]):
            path.write_bytes(invalid)
            self.assertEqual(self.refresh(f)["phase"], "rebuild")
        with np.load(path) as saved:
            data = dict(saved)
        data["matrix"][0] = [0, 0, 0]
        np.savez(path, **data)
        self.assertEqual(self.refresh(f)["phase"], "rebuild")
        self.encoder.version = "model-v2"
        self.assertEqual(self.refresh(f)["encoded"], 2)
        self.assertEqual(self.refresh(f)["phase"], "update")

    def test_damaged_zip_flags_or_method_rebuild_once_then_reuse(self):
        f = self.write("春。夏。春。夏。春。夏。")
        self.refresh(f)
        path = next(self.cache.iterdir())
        healthy = path.read_bytes()
        for offset in (8, 10):
            with self.subTest(offset=offset):
                raw = bytearray(healthy)
                raw[raw.index(b"PK\x01\x02") + offset] ^= 1
                path.write_bytes(raw)
                rebuilt = self.refresh(f)
                self.assertEqual((rebuilt["phase"], rebuilt["encoded"]), ("rebuild", 2))
                self.index = DiaryIndex(self.cache, self.encoder)
                reused = self.refresh(f)
                self.assertEqual((reused["phase"], reused["encoded"], reused["reused"]), ("update", 0, 2))

    def test_failure_never_serves_previous_and_atomic_retry(self):
        f = self.write("春。夏。春。夏。春。夏。")
        self.refresh(f)
        old = next(iter(self.index.fragments.values()))
        path = next(self.cache.iterdir())
        before = path.read_bytes()
        changed = self.write("春。秋。春。秋。春。秋。")
        self.assertFalse(self.index.current(vars(old)))
        self.assertFalse(self.index.fragments)
        with patch("diary_index.os.replace", side_effect=OSError("full")):
            with self.assertRaises(OSError):
                self.refresh(changed)
        self.assertEqual(path.read_bytes(), before)
        self.assertEqual(list(self.cache.iterdir()), [path])
        self.assertFalse(self.index.current(vars(old)))
        with patch.object(self.encoder, "encode", return_value=np.array([[np.nan, 0, 1]], dtype=np.float32)):
            with self.assertRaises(ValueError):
                self.refresh(changed)
        self.assertFalse(self.index.fragments)
        self.assertEqual(self.refresh(changed)["encoded"], 1)
        self.assertFalse(self.index.current(vars(old)))

    def test_changed_during_build_or_missing_or_unsafe_path(self):
        f = self.write("春。夏。春。夏。春。夏。")
        encode = self.encoder.encode
        def race(texts, *, query):
            (self.role / f["path"]).unlink()
            return encode(texts, query=query)
        with patch.object(self.encoder, "encode", side_effect=race):
            with self.assertRaises(StaleSource):
                self.refresh(f)
        self.assertFalse(self.index.fragments)
        for path in (f["path"], "../2026-12-23.md", "C:/2026-12-23.md"):
            with self.assertRaises(StaleSource):
                self.refresh({**f, "path": path})
        self.assertFalse(self.cache.exists())

    def test_worker_protocol_omits_text_and_errors(self):
        f = self.write("春。夏。春。夏。春。夏。")
        init = dict(op="init", cacheDir=str(self.cache), modelDir="model", device="auto")
        refresh = dict(op="refresh", roleId="first", dir=str(self.role), files=[f])
        self.refresh(f)
        ref = next(iter(self.index.fragments.values()))
        responses = []
        serve(map(json.dumps, [init, refresh, dict(op="current", reference=vars(ref)),
                               {**refresh, "files": [{**f, "object": "bad"}]}, refresh]),
              responses.append, factory=lambda *_: Encoder())
        self.assertTrue(responses[2]["current"])
        self.assertEqual(responses[3], dict(ok=False, reason="stale-source"))
        self.assertTrue(responses[4]["ok"])
        def missing(*_):
            raise RuntimeError("春。夏。春。夏。春。夏。")
        serve([json.dumps(init)], responses.append, factory=missing)
        self.assertEqual(responses[-1], dict(ok=False, reason="model-unavailable"))
        for value in ("春", f["path"], str(self.role), ref.experienceId):
            self.assertNotIn(value, str(responses))

    def test_cuda_failure_retries_the_whole_request_once_only_in_auto_mode(self):
        encoder = Ruri.__new__(Ruri)
        encoder.torch = Mock()
        encoder.model = Mock()
        encoder.device = "cuda"
        encoder.start = Mock()
        encoder._encode = Mock(side_effect=[RuntimeError(), RuntimeError(), "cpu-result"])
        encoder.allow_fallback = False
        with self.assertRaises(RuntimeError):
            encoder.encode(["春。", "夏。"], query=False)
        encoder.start.assert_not_called()
        encoder.allow_fallback = True
        self.assertEqual(encoder.encode(["春。", "夏。"], query=False), "cpu-result")
        encoder.start.assert_called_once_with("cpu")
        self.assertEqual(encoder._encode.call_args_list[-1], encoder._encode.call_args_list[-2])

    def test_closed_command_pipe_cancels_before_the_next_model_batch(self):
        encoder = Ruri.__new__(Ruri)
        encoder.torch = MagicMock()
        encoder.device = "cpu"
        encoder.tokenizer = Mock()
        with patch("ruri_worker.stopping", Event()):
            self.assertEqual(list(commands(iter(["one", "two"]))), ["one", "two"])
            with self.assertRaises(SystemExit):
                encoder.encode(["春。", "夏。"], query=False)
        encoder.tokenizer.assert_not_called()


if __name__ == "__main__":
    unittest.main()
