"""Compare Wave 3 and Wave 2 at identical recorded times, never by wall-clock time."""
import argparse
import csv
import json
import math

from PIL import Image, ImageChops

from motion import OUTPUT
from review_motion import require

# Fixed patches in the three known problem poses. A white pixel alone cannot
# establish which side of the sleeve or shoulder a moving lock lies on.
PATCHES = {
    "2-0204": [(408, 508, 461, 573)],
    "4-0091": [(186, 640, 223, 745), (497, 640, 534, 745)],
    "5-0363": [(315, 717, 357, 816)],
}


def rows(path):
    with path.open(encoding="utf-8-sig") as stream:
        return list(csv.DictReader(stream))


def white(path, box):
    with Image.open(path) as image:
        hist = image.crop(box).convert("L").histogram()
        return sum(hist[180:])


def inspect(mode):
    root = OUTPUT.parent / mode
    preview = mode.endswith("-preview")
    for name in ("sources.json", "neutral.csv", "stills.csv") if preview else (
            "sources.json", "neutral.csv", "stills.csv", "clips.csv", "input.csv"):
        require((root / name).read_bytes() == (OUTPUT / name).read_bytes(), f"Changed {name}")
    before, after = rows(OUTPUT / "samples.csv"), rows(root / "samples.csv")
    require(len(before) == len(after) == 5699, "Wrong sample count")
    metrics = [k for k in after[0] if k.startswith(("hair_", "tie_"))]
    require(all(any(k.startswith(prefix) for k in metrics) for prefix in ("hair_", "tie_")), "Missing driver")
    segments = {}
    for a, b in zip(before, after, strict=True):
        require(all(b[k] == v for k, v in a.items()), f"Baseline changed at {a['segment']} {a['time']}")
        require(all(math.isfinite(float(b[k])) for k in metrics), "Non-finite response")
        segments.setdefault(b["segment"], []).append(b)

    shots = {}
    for name in ("stills.csv", "clips.csv"):
        for row in rows(root / name):
            segment, index = row["segment"], int(row["index"])
            sample = segments[segment][index]
            require(row["sample"] == sample["time"] and row["tracked"] == sample["tracked"], "Wrong shot time")
            key = f"{segment}-{index:04d}"
            shots[key] = sample
            for directory in (root, OUTPUT):
                require((directory / f"frames/{key}.jpg").exists(), f"Missing shot {key}")
    require(len(shots) == (45 if preview else 834), "Missing planned frames")
    projections = rows(root / "profile.csv")
    expected = set(shots) | {"5-0191"}
    require(len(projections) == len(expected), "Wrong garment test count")
    for r in projections:
        index = int(r["index"])
        expected.remove(f"{r['segment']}-{index:04d}")
        require(segments[r["segment"]][index]["time"] == r["time"], "Wrong garment sample")
        require(all(math.isfinite(float(v)) for v in r.values()), "Invalid garment measurement")
        require(int(r["tie_mesh_seen"]) == 232, "Incomplete garment projection")
    garment = {"checked": len(projections),
               "minGapMm": min(float(r["tie_mesh_gap_mm"]) for r in projections),
               "maxOverlap": max(int(r["tie_mesh_overlap"]) for r in projections),
               "overlapFrames": sum(int(r["tie_mesh_overlap"]) > 0 for r in projections)}
    for i in (30, 128, 191, 250, 363, 420):
        for label in ("fixed", "driven"):
            with Image.open(root / f"profile/{label}-{i:04d}.png") as image:
                require(image.size == (480, 480), "Profile dimensions")
                require(image.convert("L").getextrema()[0] < 80, "Empty garment profile")
    patches = {}
    for key, boxes in PATCHES.items():
        patches[key] = [{"box": box, "wave2": white(OUTPUT / f"frames/{key}.jpg", box),
                         "wave3": white(root / f"frames/{key}.jpg", box)} for box in boxes]
    holds = {}
    if not preview:
        for idx in (119, 125, 128, 1301):
            name = f"7-{idx:04d}.jpg"
            with Image.open(root / f"frames/{name}") as a, Image.open(root / f"frames/hold-{name}") as b:
                diff = ImageChops.difference(a, b)
                require(diff.crop((200, 220, 520, 350)).getbbox() is None, f"Eye lag at {name}")
                holds[name] = dict(bbox=diff.getbbox(), maxRgbError=[hi for _, hi in diff.getextrema()])
    stats = {}
    for seg, samples in segments.items():
        stats[seg] = {}
        for key in metrics:
            values = [float(r[key]) for r in samples]
            peak = max(range(len(values)), key=lambda i: abs(values[i]))
            stats[seg][key] = {"min": min(values), "max": max(values),
                               "absolutePeakTime": float(samples[peak]["time"]), "last": values[-1]}
    report = {"samples": len(after), "shots": len(shots), "patches": patches,
              "garment": garment, "holds": holds, "segments": stats}
    (root / "report.json").write_text(json.dumps(report, indent=2))
    print(f"Wave 2 baseline matched for {len(after)} samples and {len(shots)} shot times")
    print(json.dumps(patches, indent=2))
    print(garment)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", nargs="?", default="dynamics", choices=["dynamics", "dynamics-preview"])
    inspect(parser.parse_args().mode)
