"""Validate the chronological driver outputs independently of the render frequency."""
import csv
import json
import math
from PIL import Image, ImageChops

from motion import AXES, OUTPUT, LABELS, read


def table(name):
    with (OUTPUT / name).open(encoding="utf-8-sig") as stream:
        return list(csv.DictReader(stream))


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def frame_path(row):
    return OUTPUT / "frames" / f"{row['segment']}-{int(row['index']):04d}.jpg"


def check():
    rows = iter(table("samples.csv"))
    report = []
    timeline = {}
    hashes = json.loads((OUTPUT / "sources.json").read_text())
    for seg in range(1, 8):
        frames, digest = read(seg)
        timeline[seg] = frames
        require(hashes[str(seg)] == digest, "Source changed")
        previous = 0
        valid = 0
        lost = []
        outputs = []
        for idx, (time, tracked, axes, weights) in enumerate(frames):
            row = next(rows)
            require(int(row["segment"]) == seg and float(row["time"]) == time, "Wrong order or timestamp")
            require(int(row["tracked"]) == tracked and abs(float(row["dt"]) - (time - previous)) < .000005,
                    "Invalid status or dt")
            require(all(math.isfinite(float(v)) for v in row.values()), "Invalid numeric output")
            require(all(float(row[k]) == v for k, v in zip(AXES, axes)), "Vector mismatch")
            require(all(float(row[key]) == value for key, value in weights.items()), "Weight mismatch")
            previous = time
            valid += tracked
            if not tracked and (not idx or frames[idx - 1][1]):
                lost.append({"from": time, "resume": None})
            if tracked and idx and not frames[idx - 1][1]:
                lost[-1]["resume"] = time
            outputs.append(row)
        keys = [key for key in outputs[0] if key.startswith(("face_", "body_"))]
        require("body_head_pitch" in keys and "face_blink" in keys, "Missing driver output")
        bounds = {key: [min(float(r[key]) for r in outputs), max(float(r[key]) for r in outputs)]
                  for key in keys}
        report.append(dict(segment=seg, rows=len(frames), tracked=valid, lost=lost, bounds=bounds))
        print(seg, len(frames), valid, lost)
    require(next(rows, None) is None, "Extra driver output")
    require(sum(r["rows"] for r in report) == 5699, "Unexpected recording size")
    for plan in ("clips.csv", "stills.csv"):
        for row in table(plan):
            frames = timeline[int(row["segment"])]
            i, target = int(row["index"]), float(row["time"])
            timestamp, tracked, *_ = frames[i]
            require(timestamp == float(row["sample"]) and tracked == int(row["tracked"]), "Shot label mismatch")
            if plan == "clips.csv":
                require((i == 0 or timestamp <= target) and (i == len(frames)-1 or frames[i+1][0] > target),
                        "Clip does not use the latest available sample")
            else:
                require(abs(timestamp-target) == min(abs(frame[0]-target) for frame in frames), "Wrong still")
            require(frame_path(row).is_file(), f"Missing capture {row}")
    holds = {}
    for idx in (119, 125, 128, 1301):
        name = f"7-{idx:04d}.jpg"
        with Image.open(OUTPUT / "frames" / name) as image, Image.open(OUTPUT / "frames" / ("hold-" + name)) as held:
            diff = ImageChops.difference(image, held)
            # These four blink samples fit the same eye box. Check that area
            # exactly and report any differences in the rest of the JPEG.
            require(diff.crop((200, 220, 520, 350)).getbbox() is None, f"Eye motion lag at {name}")
            holds[name] = dict(bbox=diff.getbbox(), maxRgbError=[hi for _, hi in diff.getextrema()])
    (OUTPUT / "holds.json").write_text(json.dumps(holds, indent=2))
    for label, row in zip(LABELS, table("vowels.csv"), strict=True):
        require(row["label"] == label and (OUTPUT / f"frames/vowel-{label}.jpg").is_file(), "Vowel capture")
    (OUTPUT / "report.json").write_text(json.dumps(report, indent=2))


if __name__ == "__main__":
    check()
