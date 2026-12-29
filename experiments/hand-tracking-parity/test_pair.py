"""Synthetic alignment checks. No Unity, hardware or recordings."""
import unittest
from paired import pair_rows, difference, transform


class PairTests(unittest.TestCase):
    def test_pair_output(self):
        from finalize import clocks
        arms = [dict(t_us=1, seq=0)]
        native = [dict(captureUs=1, seq=1)]
        rows = list(pair_rows(10000, [dict(t_us=0)], arms, native))
        left, right = zip(*rows)
        entry = dict(durationUs=10000, drawCount=2, video=1)
        clocks(left, right, entry)
        with self.assertRaises(ValueError):
            clocks(left, right[:-1], entry)
        with self.assertRaises(ValueError):
            clocks(left, [right[0], dict(right[1], face=None)], entry)
        with self.assertRaises(ValueError):
            clocks(left, [right[0], dict(right[1], observations=[])], entry)

    def test_reject_empty_render(self):
        from finalize import compare_images
        from io import BytesIO
        from PIL import Image
        blank = BytesIO()
        Image.new("RGB", (960, 540), (84,102,130)).save(blank, format="PNG")
        with self.assertRaises(ValueError):
            compare_images(blank.getvalue(), blank.getvalue())

    def test_transform(self):
        rig = dict(joints=[dict(name=name+"."+side, position=dict(x=x, y=y, z=0))
                           for x, side in ((-.15, "L"), (.15, "R"))
                           for name, y in (("UpperArm", 1), ("LowerArm", .7), ("Hand", .5))])
        from base64 import b64encode
        weights = ["jawOpen", "mouthFunnel", "mouthPucker", "mouthClose"]
        weights += [name+"_"+s for name in ("eyeBlink","mouthSmile","mouthStretch","mouthLowerDown","mouthUpperUp")
                    for s in ("L","R")]
        raw = "head#0,0,0,0,0,0|leftEye#0,0,0|rightEye#0,0,0|trackingStatus-1|" + "|".join(k+"-0" for k in weights)
        faces, frames = transform(rig, [dict(type="face", seq=0, t_us=100,
                                             raw_b64=b64encode(raw.encode()).decode())], [])
        self.assertEqual(frames, [])
        self.assertTrue(faces[0]["tracked"])
        self.assertNotIn("raw_b64", faces[0])

    def test_clock(self):
        arms = [dict(t_us=t, seq=i) for i, t in enumerate([1, 50, 16668])]
        native = [dict(captureUs=item["t_us"], seq=item["seq"] + 1) for item in arms]
        faces = [dict(t_us=120), dict(t_us=16668)]
        rows = list(pair_rows(20000, faces, arms, native))
        self.assertEqual([len(a["observations"]) for a,b in rows], [0,2,1])
        for a,b in rows:
            self.assertEqual(a["face"], b["face"])
            self.assertEqual(a["tUs"], b["tUs"])
            self.assertEqual(len(a["observations"]), len(b["observations"]))
        self.assertIsNone(rows[0][0]["face"])
        self.assertEqual(rows[1][0]["face"]["t_us"], 120)
        native[1]["captureUs"] += 1
        with self.assertRaises(ValueError):
            list(pair_rows(20000, faces, arms, native))

    def test_mismatch(self):
        hand = [dict(x=10,y=20)] * 21
        base = dict(arm=[None]*3, hand=hand, hand_present=True, held=True)
        other = dict(arm=[None]*3, hand=[dict(x=13,y=24)]*21, held=False)
        result = difference([dict(seq=2, hybrid=dict(left=base,right=base))], [dict(left=other,right=other)])
        self.assertEqual(result["left"]["changes"], [2])
        self.assertEqual(result["right"]["pixelQuantiles"], [5,5,5])


if __name__ == "__main__":
    unittest.main()
