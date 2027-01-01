"""Check the rendered traces before reviewing the movies. No Unity process required."""

import argparse
import csv
import math
from pathlib import Path


# Event frame, cue (ms), duration (ms) for each new section, including the first.
PLANS = {
    "think-e3": (360, [(0, 0, 8000), (108, 1100, 10000)]),
    "turn-think": (360, [(0, 0, 8000), (108, 1020, 8000)]),
    "lean-startle": (360, [(0, 0, 8000), (108, 1470, 8000)]),
    "wry": (219, [(0, 0, 7300)]),
    "rise-e3": (330, [(0, 0, 8000), (66, 1100, 10000)]),
    "release-e3": (420, [(0, 0, 8000), (181, 1100, 10000)]),
    "third": (360, [(0, 0, 8000), (108, 1100, 10000), (150, 1470, 8000)]),
}


def check(folder, length, events, reference):
    product = folder.name == "product"
    if int((folder / "done").read_text()) != length:
        raise ValueError(f"Unfinished recording in {folder}")
    with (folder / "trace.csv").open(encoding="utf-8-sig") as f:
        rows = [{k: float(v) for k, v in row.items() if v} for row in csv.DictReader(f)]
    with (folder / "vowels.csv").open(encoding="utf-8-sig") as f:
        lips = [list(map(float, row)) for row in csv.reader(f)]
    if len(rows) != length or len(lips) != length:
        raise ValueError(f"Trace count mismatch in {folder}")
    for frame, (row, mouth) in enumerate(zip(rows, lips)):
        label = f"{folder} frame {frame}"
        if row["frame"] != frame or not all(map(math.isfinite, row.values())):
            raise ValueError(f"Bad measurement at {label}")
        if len(mouth) != 5 or not all(0 <= v <= 1 for v in mouth) or sum(mouth) > 1.00001:
            raise ValueError(f"Bad vowel mix at {label}")
        if reference and any(abs(x - y) > 1e-5 for x, y in zip(mouth, reference[frame])):
            raise ValueError(f"Different vowel input at {label}")
        if not product:
            continue
        seq = sum(start <= frame for start, _, _ in events)
        start, cue, duration = events[seq - 1]
        clock = cue + 1000 * (frame - start) / 30
        if clock >= duration:
            seq, clock = 0, 0
        if row["playSeq"] != seq or abs(row["clipMs"] - clock) > .001:
            raise ValueError(f"Unexpected player section or clock at {label}")
        if not 0 <= row["contact"] <= 1 or abs(row["footSlipMm"] - max(row["leftMm"], row["rightMm"])) > .01:
            raise ValueError(f"Unexpected contact or foot measurement at {label}")

    def peak(key):
        return max(row[key] for row in rows)

    print(f"{folder.parent.name}/{folder.name} {length} frames "
          f"feet {peak('leftMm'):.4f}/{peak('rightMm'):.4f} mm "
          f"wrist step {peak('wristStepMm'):.2f} mm head step {peak('headStepDeg'):.2f} deg")
    if product:
        held = [row for row in rows if row["contact"] >= .99999]
        if held:
            print(f"  held {len(held)} frames, max wrist error "
                  f"{max(row['wristErrorMm'] for row in held):.4f} mm, "
                  f"max index displacement {max(row['indexChinMm'] for row in held):.4f} mm")
        for frame, _, _ in events[1:]:
            row = rows[frame]
            print(f"  #{frame} contact {row['contact']:.4f} "
                  f"wrist step {row['wristStepMm']:.3f} mm head step {row['headStepDeg']:.3f} deg")
    return lips


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("work", type=Path)
    parser.add_argument("--scenario", choices=PLANS)
    parser.add_argument("--legacy-only", action="store_true")
    args = parser.parse_args()
    for name, (count, transitions) in PLANS.items():
        if args.scenario and args.scenario != name:
            continue
        scene = args.work / "frames" / name
        common = check(scene / "common", count, transitions, None)
        if name == "think-e3":
            check(scene / "individual", count, transitions, common)
        if not args.legacy_only:
            check(scene / "product", count, transitions, common)
