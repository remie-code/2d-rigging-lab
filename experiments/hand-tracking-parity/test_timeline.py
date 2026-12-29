"""Synthetic data only. No capture files, devices, rendering or inference."""
import io
import json
from pathlib import Path
import subprocess
import unittest

from recorded import check_manifest, packets
from timeline import Frame, draws, exchange, observation

FIXTURE = Path(__file__).resolve().parents[2] / "discussion/runtime-player/architecture/hand-observation-v1.json"
# Top row red/green, bottom blue/white. Odd width in the second test catches padded rows.
RGB = bytes.fromhex("ff0000 00ff00 0000ff ffffff")
CLI = Path("C:/workspace/remie/private/hand-tracking/product/A/w1/contract-stream.exe")


def source(seq=0, stamp=0):
    return Frame(seq, stamp, 2, 2, RGB)


def face(seq, stamp, tracked=True):
    return dict(type="face", seq=seq, t_us=stamp, tracked=tracked,
                pose={"tracked": True} if tracked else None)


def encode(row):
    return (json.dumps(row) + "\n").encode()


class Timeline(unittest.TestCase):
    def test_binary(self):
        item = Frame(0, 1025, 1, 2, bytes.fromhex("ff0000 0000ff"))
        self.assertEqual(item.header(), bytes.fromhex("0100000000000000 0104000000000000 01000000 02000000"))
        with self.assertRaises(ValueError):
            Frame(0, 0, 1, 2, b"x" * 8).header()
        with self.assertRaises(ValueError):
            Frame(0, 0, 4096, 2161, b"").header()

    def test_c_fixture(self):
        item = Frame(1, 1_000_000, 640, 480, bytes(640 * 480 * 3))
        row = json.loads(FIXTURE.read_text(encoding="utf-8"))
        output = io.BytesIO()
        self.assertEqual(exchange(item, output, io.BytesIO(encode(row))), row)
        self.assertEqual(output.getvalue(), item.header() + item.rgb)
        for key, value in (("generation", 2), ("seq", True), ("captureUs", 3), ("ageUs", -1), ("width", 1)):
            with self.subTest(key=key), self.assertRaises(ValueError):
                observation(encode({**row, key: value}), item)
        boundary = encode(row)[:-1].ljust(16384)
        self.assertEqual(observation(boundary + b"\n", item), row)
        for malformed in (boundary + b"\r\n", encode(row)[:-1], b"\n" + encode(row), b'{"seq":1,"seq":2}\n'):
            with self.assertRaises(ValueError):
                observation(malformed, item)

    def test_side(self):
        item = Frame(1, 1_000_000, 640, 480, bytes(640 * 480 * 3))
        row = json.loads(FIXTURE.read_text(encoding="utf-8"))
        for patch in ({"lastDetectedUs": 1_000_000}, {"held": False}, {"arm": [None]},
                      {"hand": [None] * 21}, {"hand": [dict(x=0, y=0, score=0)] * 21},
                      {"hand": [dict(x=float("nan"), y=0, score=1)] * 21}):
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                observation(encode({**row, "right": {**row["right"], **patch}}), item)

    def test_draw_clock(self):
        video = [source(i, t) for i, t in enumerate([1, 300, 16_667, 33_334])]
        faces = [face(0, 0), face(1, 1), face(2, 1, False), face(3, 33_334)]
        rows = list(draws(33_334, video, faces, lambda item: item.seq, True))
        self.assertEqual([row["tUs"] for row in rows], [0, 16667, 33333, 50000])
        self.assertEqual([row["face"]["seq"] for row in rows], [0, 2, 2, 3])
        self.assertFalse(rows[1]["face"]["tracked"])
        self.assertEqual([[o["observation"] for o in row["observations"]] for row in rows],
                         [[], [0, 1, 2], [], [3]])
        self.assertTrue(all(o["motionMirror"] for row in rows for o in row["observations"]))

    def test_stall(self):
        rows = list(draws(1_000_000, [source()], [face(0, 1)], lambda item: item.seq))
        self.assertEqual(len(rows), 61)
        self.assertIsNone(rows[0]["face"])
        self.assertEqual(rows[-1]["face"]["t_us"], 1)
        self.assertEqual(rows[-1]["observations"], [])
        self.assertFalse(rows[0]["observations"][0]["motionMirror"])

    def test_invalid_inputs(self):
        for frames in ([], [source(1)], [source(), source(2, 1)], [source(), source(1)],
                       [source(0, 2), source(1, 1)], [source(0, 6)],
                       [source(), Frame(1, 2, 1, 4, RGB)]):
            with self.subTest(frames=frames), self.assertRaises(ValueError):
                list(draws(5, frames, [], lambda item: item.seq))
        for faces in ([face(1, 0)], [face(0, 2), face(1, 1)], [face(0, 6)]):
            with self.assertRaises(ValueError):
                list(draws(5, [source()], faces, lambda item: item.seq))

    def test_envelopes(self):
        packet = dict(seq=0, t_us=1, raw_b64="QQ==")
        self.assertEqual(list(packets([packet], 1, 1)), [dict(type="face", **packet)])
        for value in ("", "QR==", "?", "QQ=", "A" * 5464):
            with self.assertRaises(ValueError):
                list(packets([{**packet, "raw_b64": value}], 1, 1))
        with self.assertRaises(ValueError):
            list(packets([packet], 1, 2))

    def test_selected_recording(self):
        quality = dict(ok=False, udp_delay_warning=True)
        meta = dict(segment="wave", placement="front_high", synthetic=False, quality=quality,
                    duration_us=1, received=dict(video=1, udp=1), width=2, height=2)
        summary = dict(count=1, quality=quality)
        check_manifest(meta, "wave", summary)
        for patch in (dict(segment="free"), dict(placement="diagonal_high"), dict(synthetic=True),
                      dict(quality=dict(ok=False)), dict(width=4097), dict(received=dict(video=2, udp=1))):
            with self.assertRaises(ValueError):
                check_manifest({**meta, **patch}, "wave", summary)

    @unittest.skipUnless(CLI.is_file(), "A contract stream not built")
    def test_native_contract(self):
        items = [source(), source(1, 123)]
        result = subprocess.run([str(CLI)], input=b"".join(f.header()+f.rgb for f in items),
                                capture_output=True, check=True, timeout=10)
        for line, item in zip(result.stdout.splitlines(keepends=True), items, strict=True):
            row = observation(line, item)
            self.assertEqual(row["ageUs"], 0)
            for name in ("left", "right"):
                self.assertEqual(row[name], dict(held=False, lastDetectedUs=None,
                                                 arm=[None]*3, hand=[None]*21))


if __name__ == "__main__":
    unittest.main()
