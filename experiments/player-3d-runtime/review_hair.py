"""Compare only the hair change, retaining all original outputs read-only."""
import argparse
import json
import math
from collections import defaultdict

import numpy as np
from PIL import Image

from motion import OUTPUT
from review_dynamics import PATCHES, inspect, rows, white
from review_motion import require

BASE = OUTPUT.parent / "dynamics"


def waist_samples(root):
    shots = {f"{r['segment']}-{int(r['index']):04d}.jpg"
             for table in ("stills.csv", "clips.csv") for r in rows(root / table)}
    total = 0
    for name in shots:
        with Image.open(root / "frames" / name) as image:
            r, g, b = np.asarray(image.crop((306, 600, 415, 650)), dtype=np.int16).transpose(2, 0, 1)
        total += int(((r > 130) & (r > g + 6) & (r > b + 4) & (g > 100)).sum())
    return total


def compare(mode, base=BASE, before="original", after="loose"):
    root = BASE.parent / mode
    inspect(mode)
    prior, current = (rows(path / "samples.csv") for path in (base, root))
    require(current[0].keys() == prior[0].keys(), "CSV columns changed")
    same = [k for k in current[0] if not k.startswith("hair_")]
    changes = defaultdict(list)
    for a, b in zip(prior, current, strict=True):
        require(all(a[k] == b[k] for k in same), f"Non-hair change at {a['segment']} {a['time']}")
        column = "hair_fall_lag_mm"
        delta = [1000 * math.dist([float(a[f"hair_{strand}_{k}"]) for k in "xyz"],
                                  [float(b[f"hair_{strand}_{k}"]) for k in "xyz"])
                 for strand in ("fall", "lock_l", "lock_r")]
        changes[a["segment"]].append((float(a[column]), float(b[column]), *delta))
    profile = {(r["segment"], r["index"]): r for r in rows(base / "profile.csv")}
    for r in rows(root / "profile.csv"):
        require(profile[r["segment"], r["index"]] == r, "Garment projection changed")
    for r in rows(root / "rear.csv"):
        key = f"{r['segment']}-{int(r['index']):04d}"
        for label in (before, after):
            with Image.open(root / f"rear/{label}-{key}.jpg") as frame:
                require(frame.size == (480, 560), f"Missing rear image {key}")
                require(frame.convert("L").getextrema()[1] > 180, f"Empty rear image {key}")
    report = {"unchangedColumns": len(same), "unchangedSamples": len(prior),
              "rearPairs": len(rows(root / "rear.csv")), "segments": {}}
    for name, folder in ((before, base), (after, root)):
        report[name] = {key: [white(folder / f"frames/{key}.jpg", box) for box in boxes]
                        for key, boxes in PATCHES.items()}
        if not mode.endswith("-preview"):
            report[name]["waistPixels"] = waist_samples(folder)
    for segment, data in changes.items():
        report["segments"][segment] = {key: {"mean": sum(col) / len(data), "max": max(col)}
                                      for key, col in zip((before + "FallLagMm", after + "FallLagMm", "fallDeltaMm",
                                                           "leftDeltaMm", "rightDeltaMm"), zip(*data), strict=True)}
    (root / "hair.json").write_text(json.dumps(report, indent=2))
    print(f"Original non-hair fields match: {len(same)} x {len(prior)}, {report['rearPairs']} rear pairs")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", nargs="?", default="dynamics-hair", choices=["dynamics-hair", "dynamics-hair-preview"])
    compare(parser.parse_args().mode)
