"""Synthetic only. Never pass a valid camera configuration."""
from pathlib import Path
import subprocess
import sys
import unittest

OUT = Path(sys.argv.pop(1))


class Live(unittest.TestCase):
    def test_tracking_queue_conversion(self):
        subprocess.run([OUT/"live-test.exe"], timeout=5, check=True)

    def test_no_implicit_device(self):
        for args in ([], ["--camera", "", "1", "unused"],
                     ["--camera", "unused", "0", "unused"],
                     ["--camera", "unused", "9007199254740992", "unused"]):
            p = subprocess.run([OUT/"rtmw-camera.exe", *args], input=b"",
                               capture_output=True, timeout=5)
            self.assertEqual((p.returncode, p.stdout), (2, b""))

    def monitor(self, mode, stop, expected):
        with subprocess.Popen([OUT/"live-test.exe", mode], stdin=subprocess.PIPE,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE) as child:
            try:
                self.assertEqual(child.stdout.readline(), b"ready\n")
                if stop == "close":
                    child.stdin.close()
                if stop == "write":
                    child.stdin.write(b"!")
                    child.stdin.flush()
                self.assertEqual(child.wait(timeout=5), expected)
            finally:
                if child.poll() is None:
                    child.kill()

    def test_parent_eof(self):
        self.monitor("waiting", "close", 0)

    def test_stop_when_output_full(self):
        self.monitor("blocked", "write", 0)

    def test_preview_pipe_full(self):
        with subprocess.Popen([OUT/"live-test.exe", "preview"], stdin=subprocess.PIPE,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE) as child:
            try:
                self.assertEqual(child.stdout.readline(), b"ready\n")
                child.stdin.write(b"P")
                child.stdin.flush()
                # Never drain the preview pipe. Ordinary output must keep moving.
                for _ in range(45):
                    line = child.stdout.readline()
                    self.assertTrue(line)
                self.assertIn(b" on", line)
                child.stdin.close()
                self.assertEqual(child.wait(timeout=4), 0)
            finally:
                if child.poll() is None:
                    child.kill()

    def test_stalled_capture(self):
        self.monitor("waiting", None, 5)

    def test_stuck_driver(self):
        self.monitor("driver", "close", 6)


if __name__ == "__main__":
    unittest.main(verbosity=2)
