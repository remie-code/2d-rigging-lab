"""Black-box synthetic tests. No SDK, camera, model or recording required."""
import json
from pathlib import Path
import struct
import subprocess
import sys
import unittest

OUT = Path(sys.argv.pop(1))
FIXTURE = (Path(__file__).resolve().parents[2] /
           "discussion/runtime-player/architecture/hand-observation-v1.json")
LIMIT = 2**53 - 1
MISSING = dict(held=False, lastDetectedUs=None, arm=[None]*3, hand=[None]*21)


def header(seq=1, stamp=0, w=2, h=1):
    return struct.pack("<QQII", seq, stamp, w, h)


def frame(seq=1, stamp=0):
    return header(seq, stamp) + bytes([10, 13, 26, 0, 128, 255])


def expected(seq, stamp):
    return dict(version=1, generation=1, seq=seq, captureUs=stamp, ageUs=0,
                width=2, height=1, left=MISSING, right=MISSING)


class Contract(unittest.TestCase):
    def run_stream(self, payload, valid=True):
        p = subprocess.run([OUT/"contract-stream.exe"], input=payload,
                           capture_output=True, timeout=10)
        self.assertEqual(p.returncode, 0 if valid else 1)
        self.assertEqual(p.stderr == b"", valid)
        return [self.decode(line) for line in p.stdout.splitlines(keepends=True)]

    def decode(self, line):
        self.assertTrue(line.endswith(b"\n") and b"\r" not in line)
        self.assertLessEqual(len(line)-1, 16384)
        return json.loads(line.decode("utf-8"))

    def test_native_and_shared_fixture(self):
        p = subprocess.run([OUT/"contract-test.exe"], capture_output=True, timeout=10)
        self.assertEqual(p.returncode, 0, p.stderr)
        fixture, missing, partial, held = map(self.decode, p.stdout.splitlines(keepends=True))
        self.assertEqual(fixture, json.loads(FIXTURE.read_text(encoding="utf8")))
        self.assertEqual(missing, dict(expected(3, 1000000), width=1))
        right = dict(MISSING, lastDetectedUs=0, hand=[None]*20+[dict(x=-1e6, y=1e6, score=1e6)])
        self.assertEqual(partial, dict(expected(1, 0), generation=LIMIT, ageUs=LIMIT,
                                       width=16384, right=right))
        self.assertEqual(held, dict(partial, seq=LIMIT, captureUs=LIMIT, right=dict(right, held=True)))

    def test_clean_eof_and_gaps(self):
        self.assertEqual(self.run_stream(b""), [])
        self.assertEqual(self.run_stream(frame() + frame(LIMIT, LIMIT)),
                         [expected(1, 0), expected(LIMIT, LIMIT)])

    def test_header_and_payload_truncation(self):
        for size in range(1, len(frame())):
            self.assertEqual(self.run_stream(frame()[:size], False), [])

    def test_header_bounds(self):
        for invalid in (header(0), header(LIMIT+1), header(stamp=LIMIT+1),
                        header(w=0), header(h=0), header(w=16385), header(h=16385),
                        header(w=4096, h=2161)):
            self.assertEqual(self.run_stream(invalid+b"\0"*100000, False), [])

    def test_strict_order(self):
        for invalid in (frame(2, 3), frame(1, 3), frame(3, 2), frame(3, 1)):
            self.assertEqual(self.run_stream(frame(2, 2)+invalid, False), [expected(2, 2)])


if __name__ == "__main__":
    unittest.main(verbosity=2)
