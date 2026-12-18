"""Synthetic inputs only. Does not launch a player, receiver or GPU counter."""
import unittest

from report import NAME, continuity, decode, gpu_metrics, load_metrics, reception, summarize_leg


def marker(frame):
    return bytes(255 * ((frame >> n) & 1) for n in range(32)).hex()


def row(qpc, frame, event="frame", enabled=1):
    return dict(qpc=qpc, frequency=1000, frame=frame, event=event, enabled=enabled, segment=1)


def notice(qpc, frame, **kw):
    return dict(dict(qpc=qpc, name=NAME, width=720, height=840, zero=False,
                     elapsedMs=qpc - 3, connection=1, head=marker(frame), tail=marker(frame)), **kw)


def sample(qpc, cpu):
    return dict(qpc=qpc, cpu100ns=cpu, private=1, working=2)


class TestReport(unittest.TestCase):
    def test_loop_and_sampled_peak(self):
        rows = [row(0, 0, "start"), dict(row(98, 1), segment="7"),
                dict(row(115, 2), segment="1"), row(140, 2, "off", 0)]
        samples = [sample(50, 1), dict(sample(120, 2), private=1024**2), sample(160, 3)]
        result = continuity(rows, samples, [notice(109, 1), notice(128, 2)], 1000)
        self.assertEqual(result["wraps"][0]["updateMs"], 17)
        self.assertEqual(result["wraps"][0]["noticeMs"], 19)
        self.assertEqual(result["memoryMiB"]["preOff"]["private"], 1)
        self.assertEqual(result["memoryMiB"]["peakPrivate"]["seconds"], .12)

    def test_bits(self):
        self.assertEqual(decode("ff0000ff" + "00" * 27 + "ff"), 0x80000009)
        with self.assertRaises(ValueError):
            decode("80" * 32)

    def test_recovery(self):
        before = [row(1, 0, "on"), row(2, 1), row(18, 2), row(34, 3),
                  row(51, 3, "off", 0), row(52, 4, enabled=0), row(90, 4, "on"), row(92, 5)]
        after = [row(200, 100, "on"), row(205, 101)]
        events = [notice(7, 1), notice(40, 3), notice(98, 5), notice(211, 101)]
        res = reception([(before, 0), (after, 150)], events, 1000)
        self.assertFalse(any(res["faults"].values()))
        a, b, c = res["phases"]
        self.assertEqual(a["missing"], [2])
        self.assertEqual(a["updateToNoticeMs"]["mean"], 5.5)
        self.assertEqual(a["noticeIntervals"]["ms"]["max"], 33)
        self.assertEqual(b["noticeGapMs"], 58)
        self.assertEqual(b["onToNoticeMs"], 8)
        self.assertEqual(c["launchToNoticeMs"], 61)
        self.assertEqual(c["firstUpdateToNoticeMs"], 6)
        with self.assertRaises(ValueError):
            reception([(before, 0), (after, 150)], events[:-1], 1000)

    def test_bad_frames(self):
        rows = [row(1, 0, "on"), row(2, 1), row(18, 2)]
        events = [notice(5, 0, zero=True), notice(7, 1, tail=marker(0)),
                  notice(8, 1, name="wrong"), notice(9, 2), notice(20, 2),
                  notice(21, 2), notice(22, 1), notice(23, 1, head="ab", tail="ab")]
        faults = reception([(rows, 0)], events, 1000)["faults"]
        self.assertEqual(set(faults.values()), {1})

    def test_load(self):
        samples = [sample(100, 50), sample(1100, 15000050), sample(2100, 25000050)]
        load = load_metrics(samples, 1000)
        self.assertEqual(load["cpuCorePercent"], 125)
        data = [dict(qpc=i, gpuPercent=i, memoryBusyPercent=12, encoderPercent=0, usedMiB=789)
                for i in (0, 10, 12, 15)]
        gpu = gpu_metrics(data, 10, 15)
        self.assertEqual(gpu["gpuPercent"]["n"], 2)
        self.assertEqual(gpu["gpuPercent"]["mean"], 11)
        rows = [row(0, 0, "start", 0), row(100, 1, enabled=0), row(1100, 2, enabled=0),
                row(2100, 3, enabled=0), row(2200, 3, "stop", 0), row(2300, 3, "closed", 0)]
        leg = dict(base=0, cycle=None, mode="off", pid=1, samples=samples)
        self.assertEqual(summarize_leg(rows, leg, 1000)["updateFps"], 1)
        rows[1]["frequency"] = 5
        with self.assertRaises(ValueError):
            summarize_leg(rows, leg, 1000)


if __name__ == "__main__":
    unittest.main()
