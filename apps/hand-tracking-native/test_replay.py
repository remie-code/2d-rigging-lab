"""W4 synthetic replay only. No models, real video, cameras or GPU sessions."""
import json
import os
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import unittest

OUT = Path(sys.argv.pop(1))


def frame(seq=1, stamp=0, red=42):
    return struct.pack("<QQII", seq, stamp, 2, 1) + bytes([red, 0, 0] * 2)


class Replay(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(dir=OUT)
        self.addCleanup(directory.cleanup)
        self.rgb = Path(directory.name)/"rgb.bin"
        self.origin = self.rgb.with_name("origin.txt")
        self.stats = self.rgb.with_name("stats.json")

    def start(self):
        return subprocess.Popen([OUT/"replay-test.exe", "--camera", "replay", "7", "synthetic"],
                                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                env=dict(os.environ, HAND_REPLAY_RGB=str(self.rgb),
                                         HAND_REPLAY_ORIGIN=str(self.origin),
                                         HAND_REPLAY_STATS=str(self.stats)))

    def test_no_real_devices(self):
        deps = (OUT/"replay-dependents.txt").read_text(errors="ignore").lower()
        self.assertIn("onnxruntime.dll", deps)
        self.assertNotIn("mfreadwrite.dll", deps)
        exe = OUT/"rtmw-replay.exe"
        listing = subprocess.check_output([exe, "--list"], timeout=5)
        self.assertEqual(json.loads(listing), [dict(id="replay", name="Replay")])
        run = subprocess.run([exe, "--camera", "hardware", "1", "unused"],
                             capture_output=True, timeout=5)
        self.assertEqual((run.returncode, run.stdout), (2, b""))

    def test_latest_loop_stats_and_eof(self):
        self.rgb.write_bytes(frame() + frame(2, 10000, 11) + frame(3, 25000, 50))
        with self.start() as child:
            try:
                rows = [json.loads(child.stdout.readline()) for _ in range(6)]
                child.stdin.close()
                self.assertEqual(child.wait(timeout=5), 0)
            finally:
                if child.poll() is None:
                    child.kill()
        origin = int(self.origin.read_text(encoding="ascii"))
        prev = 0
        for row in rows:
            self.assertEqual(row["generation"], 7)
            self.assertGreater(row["seq"], prev)
            prev = row["seq"]
            cycle, index = divmod(prev - 1, 3)
            self.assertEqual(row["captureUs"], origin + cycle*40000 + [0, 10000, 25000][index])
            self.assertEqual(row["left"]["arm"][0]["x"], [42, 11, 50][index])
            self.assertGreaterEqual(row["ageUs"], 40000)
        self.assertGreater(prev, len(rows))
        stats = json.loads(self.stats.read_text())
        self.assertEqual(stats["published"], stats["inferred"] + stats["skipped"])
        self.assertGreater(stats["skipped"], 0)
        self.assertGreaterEqual(stats["inferred"], len(rows))
        self.assertGreaterEqual(stats["inference"]["p95Us"], 40000)
        for part in ("preprocess", "inference", "postprocess"):
            self.assertGreaterEqual(stats[part]["meanUs"], 0)

    def test_origin_and_stats_are_exclusive(self):
        self.rgb.write_bytes(frame())
        for path in (self.origin, self.stats):
            path.write_bytes(b"existing")
            with self.start() as child:
                self.assertEqual(child.wait(timeout=5), 4)
            self.assertEqual(path.read_bytes(), b"existing")
            path.unlink()

    def test_invalid_streams(self):
        for payload in (b"", frame(2), frame(1, 1), frame()[:-1], frame()+frame(3, 10000)):
            self.rgb.write_bytes(payload)
            with self.start() as child:
                self.assertEqual(child.wait(timeout=5), 4)
            self.origin.unlink(missing_ok=True)
            self.stats.unlink(missing_ok=True)


if __name__ == "__main__":
    unittest.main(verbosity=2)
