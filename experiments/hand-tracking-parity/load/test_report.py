"""All fixtures are in memory. No device, input file, or report output needed."""
from io import BytesIO
import json
from pathlib import Path
from struct import pack
from unittest import TestCase, main
from unittest.mock import patch

from report import input_stats, summarize


class ReportTests(TestCase):
    def test_frame_offsets_and_truncation(self):
        frame = bytes(1280*720*3)
        raw = pack("<QQII", 1, 0, 1280, 720) + frame + pack("<QQII", 2, 33000, 1280, 720) + frame
        path = Path("sample")
        with patch.object(Path, "open", return_value=BytesIO(raw)), patch.object(Path, "stat") as info:
            info.return_value.st_size = len(raw)
            self.assertEqual(input_stats(path, 66000)["belowCapInterval"], 1)
        with patch.object(Path, "open", return_value=BytesIO(raw[:-1])), patch.object(Path, "stat") as info:
            info.return_value.st_size = len(raw)-1
            with self.assertRaises(ValueError):
                input_stats(path, 66000)

    def setUp(self):
        ticks = range(0, 6_000_000, 50_000)
        phase = dict(label="on", start=0, end=6_000_000,
                     cpu=[dict(us=t, cpu=5, obs=True) for t in ticks[::20]],
                     gpu=[[t, 10, 200] for t in ticks[::20]])
        self.data = dict(phases=[phase], period=1_000_000, pid=1, faceAcks=list(ticks),
                         arrivals=[[t+4000, i, t, 3500] for i, t in enumerate(ticks)],
                         acknowledgements=[[t+5000, i] for i, t in enumerate(ticks)])
        self.render = "header\n" + "".join(f"{t},1000000,1,1080,1920,0\n" for t in ticks)
        self.sender = "header\n" + "".join(f"{t},1000000,{i},0\n" for i, t in enumerate(ticks))
        self.native = dict(inferred=120, published=130, skipped=10)

    def report(self):
        files = {"load.json": json.dumps(self.data), "estimate.json": json.dumps(self.native),
                 "timings.1.render.csv": self.render, "timings.1.sender.csv": self.sender}
        with patch.object(Path, "read_text", lambda path: files[path.name]), patch("report.input_stats"):
            return summarize(Path("synthetic"))

    def test_metrics_and_boundary(self):
        report = self.report()
        self.assertEqual(report["first"], report["last"])
        self.assertEqual(report["on"]["render"], [20, 50, 50, 50])
        self.assertEqual(report["on"]["ackMs"], [5, 5, 5])
        self.assertEqual(report["on"]["childToHostMs"], [.5, .5, .5])
        self.assertEqual(report["on"]["hostToAckMs"], [1, 1, 1])
        self.assertEqual(report["on"]["seqSteps"], {1: 119})

    def test_missing_obs(self):
        self.data["phases"][0]["cpu"][1]["obs"] = False
        with self.assertRaises(ValueError):
            self.report()

    def test_bad_native_count(self):
        self.native["inferred"] -= 1
        with self.assertRaises(ValueError):
            self.report()

    def test_dropped_timing(self):
        self.sender = self.sender.replace(",0\n", ",1\n")
        with self.assertRaises(ValueError):
            self.report()


if __name__ == "__main__":
    main()
