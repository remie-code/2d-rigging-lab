"""Validate the staged W5 image pairs, player clocks, measured shapes and digests."""
import argparse
import csv
import hashlib
import json
import math
from pathlib import Path

from prepare import REPLACEMENTS, SIZES, TAKES


def check(ok, message):
    if not ok:
        raise ValueError(message)


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def frames(folder, n, verify_archive):
    check(int((folder / "done").read_text()) == n, f"Wrong frame count {folder}")
    names = [f"{i:03}{v}.jpg" for i in range(n) for v in SIZES]
    actual = {p.name for p in folder.glob("*.jpg") if p.stat().st_size}
    check(set(names) == actual, f"Missing/extra image in {folder}: {sorted(set(names) ^ actual)[:4]}")
    if verify_archive:
        sha = hashlib.sha256()
        for name in names:
            sha.update((folder / name).read_bytes())
        check(sha.hexdigest() == (folder / "archive.sha256").read_text(), f"Changed archive {folder}")


def verify_take(work, motions, take):
    number, clip = take["id"], take["clipId"]
    n = REPLACEMENTS.get(number, take["frames"])
    scene = work / "frames" / f"{number:02}"
    old, new = scene / "legacy", scene / "product"
    frames(old, n, number not in REPLACEMENTS)
    frames(new, n, False)
    approved = read(new / "approved.json")
    path = motions / "speech" / (clip + ".json")
    profile = motions / "profiles" / (approved["modelSha256"] + ".json")
    check(approved["id"] == clip and approved["sha256"] == digest(path)
          and digest(profile) == approved["profileSha256"], f"Unmatched activation for {number}")
    check(read(path)["durationMs"] == n * 25, f"Duration mismatch {clip}")
    with (old / "vowels.csv").open(encoding="utf-8-sig") as f:
        lips = [list(map(float, values)) for values in csv.reader(f)]
    if number not in REPLACEMENTS:
        original = (work / take["input"]).read_text(encoding="utf-8-sig").splitlines()
        check(lips == [list(map(float, line.split()[-5:])) for line in original], f"Original vowels {clip}")
    rows = [json.loads(line) for line in (new / "trace.jsonl").read_text(encoding="utf-8-sig").splitlines()]
    check(len(rows) == len(lips) == n, f"Length mismatch {clip}")
    for i, (frame, vowels) in enumerate(zip(rows, lips)):
        label = f"{clip} frame {i}"
        check((frame["frame"], frame["clipMs"], frame["playSeq"]) == (i, 25 * i, 1), f"Clock {label}")
        check(all(math.isfinite(v) for k, v in frame.items() if k != "mouth"), f"Bad sample {label}")
        check(len(vowels) == len(frame["mouth"]) == 5 and sum(vowels) <= 1.00001
              and all(0 <= a <= 1 and abs(a - b) < 1e-5 for a, b in zip(vowels, frame["mouth"])),
              f"Vowels {label}")
        check(all(0 <= frame[key] <= 1.00001 for key in ("contact", "priority", "Blink", "EyeSmile",
              "MouthSmile", "WrySmile", "Startled", "MouthFlat", "GazeLeft", "GazeRight", "GazeUp", "GazeDown")),
              f"Shape range {label}")
        check(frame["Blink"] + frame["EyeSmile"] <= 1.00001 and
              frame["WrySmile"] + frame["Startled"] <= 1.00001, f"Expression overlap {label}")
        check(not (frame["GazeLeft"] and frame["GazeRight"]) and
              not (frame["GazeUp"] and frame["GazeDown"]), f"Opposing gaze {label}")
    return n, {key: max((frame[key], number, frame["frame"]) for frame in rows)
               for key in ("feetMm", "wristErrorMm", "headStepDeg", "wristStepMm", "contact")}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("work", type=Path)
    parser.add_argument("--motions", type=Path, default=Path(__file__).resolve().parents[4] /
                        "apps/runtime-player/assets/stage3d-motions")
    parser.add_argument("--through", type=int, choices=range(1, 53), default=52)
    args = parser.parse_args()
    check(read(args.work / "takes.json") == TAKES and len(TAKES) == 52, "Catalogue mismatch")
    peaks, total = {}, 0
    for take in TAKES[:args.through]:
        count, measured = verify_take(args.work, args.motions, take)
        total += count
        for key, value in measured.items():
            peaks[key] = max(value, peaks.get(key, value))
    print(args.through, "paired takes,", total, "frames per version,", total * 6, "stills")
    for key, (value, number, frame) in peaks.items():
        print(f"Max {key}: {value:.6f} at {number:02}/{frame:03}")
