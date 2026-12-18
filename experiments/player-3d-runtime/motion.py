"""Stage Wave 2 offline input and a fixed-time shot list. Never binds a socket."""
import base64
import bisect
import csv
import hashlib
import json
import math
import argparse
from pathlib import Path
from statistics import median

HERE = Path(__file__).resolve().parent
RECORDINGS = HERE.parent / "player-tracking-recorder/recordings"
VOWELS = HERE.parents[1] / "test_data/iFaceMocap/vowels"
OUTPUT = HERE / "local/motion"
FPS = 20
# Seconds from the start of each recording. Keep cuts separate from sample processing.
CLIPS = {
    1: [(7, 8.5)], 2: [(3, 8.5)], 3: [(0, 3.1)], 4: [(1, 6.5)],
    5: [(.4, 7.2)], 6: [(1.2, 5.8), (12.4, 14)], 7: [(2, 3.7), (16.4, 24.5), (25.8, 27.4)],
}
STILLS = {
    1: [6.5, 7.5, 8.5],
    2: [3.4, 4.5, 5.65, 6.5, 7.65],
    3: [.1, .85, 1.5, 3],
    4: [1.52, 2.22, 2.85, 3.2, 4, 5.6, 6.4],
    5: [.5, 2.14, 4.17, 6.05, 7],
    6: [1.58, 1.8, 3.05, 3.92, 4.49, 4.9, 5.54, 9.1, 12.94, 13.14],
    7: [.14, 2.78, 3, 3.2, 4.54, 6, 16.64, 17.08, 21.16, 24.24, 26.6],
}
# Additional rear comparison. Keep the original front capture plan unchanged.
HAIR_CLIPS = [(7, 16.4, 20.4), (2, 3, 8), (5, 1.2, 4.2), (5, 5.4, 7.2)]
LABELS = ["neutral", "a", "i", "u", "e", "o"]
AXES = [f"{part}_{axis}" for part in ("head", "position", "leftEye", "rightEye") for axis in "xyz"]


def parse(raw):
    channels, vectors = {}, {}
    for field in base64.b64decode(raw, validate=True).decode("utf8").strip("|").split("|"):
        if "#" in field:
            key, data = field.lstrip("=").split("#")
            vectors[key] = list(map(float, data.split(",")))
        else:
            key, value = field.split("-", 1)
            if key in channels:
                raise ValueError("Duplicate blendshape")
            channels[key] = float(value)
    status = channels.pop("trackingStatus")
    if status not in (0, 1) or [len(vectors[x]) for x in ("head", "leftEye", "rightEye")] != [6, 3, 3]:
        raise ValueError("Invalid tracking data")
    axes = vectors["head"] + vectors["leftEye"] + vectors["rightEye"]
    if not all(map(math.isfinite, axes)) or not all(0 <= v <= 100 for v in channels.values()):
        raise ValueError("Invalid tracking value")
    return int(status), axes, {k: v / 100 for k, v in channels.items()}


def read(segment):
    raw = (RECORDINGS / f"{segment}.json").read_bytes()
    data = json.loads(raw)
    if data["index"] != segment - 1:
        raise ValueError("Wrong recording index")
    previous = -1
    result = []
    for frame in data["frames"]:
        ms = frame["ms"]
        if not previous < ms < data["durationMs"] or ms < 0:
            raise ValueError("Out-of-order timestamp")
        result.append((ms / 1000, *parse(frame["raw"])))
        previous = ms
    return result, hashlib.sha256(raw).hexdigest()


def write_csv(path, header, rows):
    with path.open("w", newline="", encoding="utf8") as stream:
        writer = csv.writer(stream)
        writer.writerow(header)
        writer.writerows(rows)


def stage(mode="motion"):
    output = OUTPUT.parent / mode
    output.mkdir(exist_ok=True, parents=True)
    series = {}
    hashes = {}
    for seg in CLIPS:
        series[seg], hashes[seg] = read(seg)
    keys = sorted(series[1][0][3])
    neutral = [axes + [w[k] for k in keys] for _, valid, axes, w in series[1] if valid]
    baseline = list(map(median, zip(*neutral)))
    header = ["segment", "time", "tracked", *AXES, *keys]
    write_csv(output / "neutral.csv", header, [[1, 0, 1, *baseline]])
    movies, stills, rows = [], [], []
    for seg, samples in series.items():
        times = [s[0] for s in samples]
        requested = set()
        for clip, (start, stop) in enumerate([] if mode.endswith("-preview") else CLIPS[seg]):
            for i in range(round((stop - start) * FPS)):
                t = start + i / FPS
                idx = max(0, bisect.bisect_right(times, t) - 1)
                requested.add(idx)
                movies.append([seg, clip, t, idx, times[idx], samples[idx][1]])
        for t in STILLS[seg]:
            idx = min(range(len(times)), key=lambda x: abs(times[x] - t))
            requested.add(idx)
            stills.append([seg, t, idx, times[idx], samples[idx][1]])
        for idx, (time, valid, axes, w) in enumerate(samples):
            if w.keys() != set(keys):
                raise ValueError("Inconsistent input channels")
            rows.append([int(idx in requested), seg, time, valid, *axes, *[w[k] for k in keys]])
        print(f"{seg}: all={len(samples)} tracked={sum(s[1] for s in samples)} shots={len(requested)}")
    write_csv(output / "input.csv", ["capture", *header], rows)
    write_csv(output / "clips.csv", ["segment", "clip", "time", "index", "sample", "tracked"], movies)
    write_csv(output / "stills.csv", ["segment", "time", "index", "sample", "tracked"], stills)
    if mode.startswith(("dynamics-hair", "dynamics-pendulum")):
        selected = [r for seg, start, end in HAIR_CLIPS for r in movies
                    if r[0] == seg and start <= r[2] < end]
        rear = sorted({(s, i) for s, _, i, *_ in stills} | {(r[0], r[3]) for r in selected})
        write_csv(output / "rear.csv", ["segment", "index"], rear)
    (output / "sources.json").write_text(json.dumps(hashes, indent=2))
    if mode != "motion":
        return
    vowels = []
    for i, label in enumerate(LABELS):
        mean = json.loads((VOWELS / f"vowel_{label}.json").read_text())["blendshapes"]
        values = [mean[k]["mean"] if k in mean and not k.startswith("eyeLook") else baseline[12 + j]
                  for j, k in enumerate(keys)]
        vowels.append([i + 1, 0, 1, *baseline[:12], *values])
    write_csv(OUTPUT / "vowel-input.csv", header, vowels)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", nargs="?", default="motion", choices=["motion", "dynamics", "dynamics-preview",
        "live-input", "dynamics-hair", "dynamics-hair-preview", "dynamics-pendulum",
        "dynamics-pendulum-preview", "pendulum-hold"])
    stage(parser.parse_args().mode)
