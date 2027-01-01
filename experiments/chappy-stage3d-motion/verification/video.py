"""Join read-only Spout captures to nearby Unity samples and local Cockpit events."""
import bisect
import csv
import json
import subprocess
import sys
import uuid
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

VOWELS = "AIUEO"


def read_run(root):
    events = [json.loads(line) for line in (root / "events.jsonl").read_text().splitlines()]
    captures = [e for e in events if e["event"] == "capture"]
    cues = []
    for e in events:
        if e["event"] != "cockpit":
            continue
        cue = e["detail"]
        if cue["event"] == "start":
            epoch = cue["epochMs"]
        cues.append(dict(cue, ms=epoch + cue["atMs"]))
    with (root / "motion.csv").open(encoding="utf-8-sig", newline="") as f:
        rows = [{k: float(v) for k, v in row.items() if k not in ("clipId", "poseId", "gestureId")}
                for row in csv.DictReader(f)]
    for row in rows:
        row["open"] = sum(row["Mouth_" + v] for v in VOWELS)
    return captures, cues, rows


def measure(captures, cues, rows):
    first, last = captures[0]["unixMs"], captures[-1]["unixMs"]
    samples = [r for r in rows if first <= r["unixMs"] <= last]
    assert samples and first <= cues[0]["ms"] < cues[-1]["ms"] <= last
    assert all(r["frameSeq"] >= 0 for r in samples)
    assert all(0 <= r["open"] <= 80.001 for r in samples)
    assert all(r["Mouth_" + v] == r["Ink_" + v] for r in samples for v in VOWELS)
    assert all(e["result"] == "accepted" for e in cues if e["event"] == "reply")
    speakers = [e for e in cues if e["event"] == "player" and e["op"] == "started"]
    stops = [e for e in cues if e["event"] == "control"]
    assert [e["op"] for e in stops] == ["interrupt", "kill", "kill"]
    assert [e["venue"] for e in speakers] == ["stream"] * 6 + ["discord"] * 2
    assert sum(e["event"] == "done" and e["result"] == "ok" for e in cues) == 2
    sentences = []
    for e in speakers:
        start = e["ms"]
        stop = next((s for s in stops if start <= s["ms"] < start + 1500), None)
        end = stop["ms"] if stop else start + 2400
        speech = [r for r in samples if start <= r["unixMs"] < end]
        peaks = {v: max(speech, key=lambda r: r["Mouth_" + v]) for v in VOWELS}
        expected = "AIU" if stop else VOWELS
        times = [peaks[v]["unixMs"] - start for v in expected]
        assert times == sorted(times) and all(peaks[v]["Mouth_" + v] > 10 for v in expected)
        info = dict(venue=e["venue"], generation=e["generation"], section=e["sectionIndex"],
                    peakMs=times, peakWeights=[peaks[v]["Mouth_" + v] for v in expected])
        if stop:
            retry = next(c for c in cues if c["event"] == "request" and c["op"] == "open" and c["ms"] > end)
            assert retry["venue"] == e["venue"] and retry["generation"] > e["generation"]
            settled = [r for r in samples if end + 450 <= r["unixMs"] < min(end + 590, retry["ms"])]
            assert settled and max(r["open"] for r in settled) < 0.01
            closed = next(r for r in samples if end <= r["unixMs"] < retry["ms"] and r["open"] == 0)
            gap = [r for r in samples if closed["unixMs"] <= r["unixMs"] < retry["ms"]]
            assert max(r["open"] for r in gap) == 0
            # The old E/O would arrive during the pause or early in the next utterance.
            early = [r for r in samples if end <= r["unixMs"] < retry["ms"] + 1000]
            assert max(r["Mouth_E"] + r["Mouth_O"] for r in early) == 0
            info.update(stop=stop["op"], settledMax=max(r["open"] for r in settled),
                        firstZeroMs=closed["unixMs"]-end, retryOpenMs=retry["ms"]-end,
                        retryGeneration=retry["generation"], noOldEOSamples=len(early))
        sentences.append(info)
    def span(key):
        values = [r[key] for r in samples]
        return [min(values), max(values)]
    assert span("Blink")[1] > 50 and span("MouthSmile")[1] > span("MouthSmile")[0]
    assert span("swingDeg")[1] > span("swingDeg")[0]
    return dict(sentences=sentences, captures=len(captures), samples=len(samples), durationMs=last-first,
                expired=sum(r["frameSeq"] < 0 for r in samples), swingDeg=span("swingDeg"),
                corners=span("MouthSmile"), blink=span("Blink"), opening=span("open"),
                longestGapMs=max(b["unixMs"] - a["unixMs"] for a, b in zip(captures, captures[1:])))


def render(root, captures, cues, rows, names=None):
    # Keep the previous received image until the next sample. No motion interpolation.
    start = captures[0]["unixMs"]
    times = [e["unixMs"] for e in captures]
    normal = ImageFont.truetype("C:/Windows/Fonts/meiryo.ttc", 21)
    bold = ImageFont.truetype("C:/Windows/Fonts/meiryob.ttc", 29)
    command = ["ffmpeg", "-v", "error", "-nostdin", "-n", "-f", "rawvideo", "-pix_fmt", "rgb24",
               "-s", "1280x960", "-r", "30", "-i", "-", "-an", "-c:v", "libx264", "-crf", "17",
               "-preset", "fast", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
               str(root / ("acting.mp4" if names else "speech.mp4"))]
    previous = None
    with subprocess.Popen(command, stdin=subprocess.PIPE) as encoder:
        for i in range(round((times[-1] - start) * .03) + 2):
            index = bisect.bisect_right(times, start + i * 1000 / 30) - 1
            if previous != index:
                previous = index
                ms = times[index]
                sample = min(rows, key=lambda r: abs(r["unixMs"] - ms))
                raw = (root / ("raw-%s.rgba" % captures[index]["file"])).read_bytes()
                size = (540, 640) if captures[index].get("preview") else (1080, 1280)
                assert len(raw) == size[0]*size[1]*4
                image = Image.frombytes("RGBA", size, raw).resize((810, 960), Image.Resampling.LANCZOS)
                assert image.getchannel("A").getextrema() == (0, 255)
                canvas = Image.new("RGB", (1280, 960), "#142036")
                canvas.paste("#dee6f0", (0, 0, 810, 960))
                canvas.paste(image, mask=image.getchannel("A"))
                draw = ImageDraw.Draw(canvas)
                def label(y, text, large=False, color="#f0f5ff"):
                    draw.text((850, y), text, fill=color, font=bold if large else normal)
                label(42, "Spout2 受信映像", True)
                label(97, "固定入力・模擬再生・無音")
                label(143, f"{(ms-start)/1000:05.2f} 秒")
                current = [e for e in cues if e["ms"] <= ms and e["event"] in ("player", "control", "done")]
                state = "待機"
                if current:
                    cue = current[-1]
                    venue = "配信" if cue["venue"] == "stream" else "Discord"
                    if cue["event"] == "player" and cue["op"] == "started":
                        state = f"{venue}   発話 {cue['generation']} / {cue['sectionIndex']+1} 文目"
                    elif cue["event"] == "control" or cue.get("op") == "stopped":
                        control = next(e for e in reversed(current) if e["event"] == "control")
                        state = venue + ("   中断" if control["op"] == "interrupt" else "   KILL")
                if names:
                    state = names.get(sample["clipId"], "待機")
                    label(249, f"再生 {int(sample['playSeq'])}    {sample['clipMs']:.0f} ms    顎 {sample['contact']:.2f}")
                label(205, state, True, "#86f1d9")
                label(288, "Unity の近接サンプル（%）")
                for n, key in enumerate(["Mouth_" + v for v in VOWELS] + ["open", "MouthSmile", "Blink"]):
                    y = 348 + n * 59
                    name = ["あ", "い", "う", "え", "お", "開度", "口角", "瞬き"][n]
                    value = sample[key]
                    label(y, f"{name}")
                    draw.rectangle((927, y+10, 1147, y+21), "#35415a")
                    if value > 0:
                        draw.rectangle((927, y+10, 927 + 2.2 * value, y+21), "#86f1d9")
                    draw.text((1162, y), f"{value:5.1f}", font=normal)
                label(857, f"揺れの最大角度   {sample['swingDeg']:.2f}°")
                pixels = canvas.tobytes()
            encoder.stdin.write(pixels)
        encoder.stdin.close()
        assert encoder.wait() == 0


if __name__ == "__main__":
    assert sys.argv[2:] in ([], ["--measure"])
    folder = Path(__file__).resolve().parents[3] / "apps/runtime-player/local/chappy-w2" / str(uuid.UUID(sys.argv[1]))
    data = read_run(folder)
    report = measure(*data)
    print(json.dumps(report))
    if not sys.argv[2:]:
        (folder / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
        render(folder, *data)
