"""Check the W4 parent input, legacy stills and measured product performance."""
import argparse
import hashlib
import json
import math
from pathlib import Path


def require(valid, message):
    if not valid:
        raise ValueError(message)


def stills(folder, length, views):
    expected = {f"{i:04}{view}.jpg" for i in range(length) for view in views}
    actual = {f.name for f in folder.glob("*.jpg") if f.stat().st_size}
    require(actual == expected and int((folder / "done").read_text()) == length,
            f"Incomplete sequence {folder}, missing/extra {sorted(actual ^ expected)[:4]}")


def check_inputs(name, rows, events, clips):
    game = name != "continuous"
    require(len(rows) == (750 if game else 5400), f"{name} length")
    points, starts, poses = [], [], []
    previous = None
    for i, row in enumerate(rows):
        label = f"{name} frame {i}"
        selection, gaze = row["neutral"], row["gaze"]
        if selection != previous:
            require(previous is None or selection["selectionSeq"] > previous["selectionSeq"], label)
            previous = selection
            pose, gesture = selection["poseId"], selection["gestureId"]
            require(clips[pose]["kind"] == "sustained", label)
            if not poses or poses[-1][1] != pose:
                poses.append((i, pose))
            if gesture:
                require(clips[gesture]["kind"] == "temporary", label)
                starts.append((i, gesture))
        if gaze:
            require(all(0 <= gaze[k] <= 1 for k in ("x", "y", "strength")), label)
            point = (gaze["x"], gaze["y"], gaze.get("epoch"))
            if not points or points[-1][1] != point:
                points.append((i, point))
    if game:
        k = int(name[-1])
        pose = ("cinema-chin", "cinema-lean", "cinema-rest")[k]
        require(poses == [(0, pose)] and not starts, f"Unexpected pose in {name}")
        for (i, (x, y, _)), (t, a, b, _) in zip(points, events[k]["events"], strict=True):
            require(i == round(t * 30) and math.hypot(a - x, b - y) < 1e-6, f"{name} gaze at {i}")
    else:
        require([i for i, _ in poses] == list(range(0, 5400, 1080)) and len(starts) == 9,
                "Expected five 36 second sections and nine gestures")
    print(name, len(rows), "frames,", len(points), "gaze points, poses", poses, "gestures", starts)
    return starts


def check_approval(folder, motions):
    approved = json.loads((folder / "approved.json").read_text())
    for entry in approved["neutral"]:
        path = motions / "neutral" / (entry["id"] + ".json")
        require(hashlib.sha256(path.read_bytes()).hexdigest() == entry["sha256"], f"Changed clip {path}")
    profile = motions / "profiles" / (approved["modelSha256"] + ".json")
    require(hashlib.sha256(profile.read_bytes()).hexdigest() == approved["profileSha256"], f"Changed {profile}")
    print(f"  {len(approved['neutral'])} approved clips and profile match")


def check_trace(folder, inputs, starts, clips):
    rows = [json.loads(line) for line in (folder / "trace.jsonl").read_text(encoding="utf-8-sig").splitlines()]
    observed = []
    for i, (row, source) in enumerate(zip(rows, inputs, strict=True)):
        label = f"{folder} frame {i}"
        require(row["frame"] == i and row["pose"] == source["neutral"]["poseId"], label)
        require(all(math.isfinite(row[k]) for k in ("rx", "ry", "pitch", "yaw", "eyeX", "eyeY",
                "headPitch", "headYaw", "headStepDeg", "wristStepMm", "feetMm", "wristErrorMm")), label)
        require(all(0 <= row[k] <= 1 for k in ("contact", "priority", "blink")), label)
        if row["priority"] == 1:
            require(not any(row[k] for k in ("rx", "ry", "pitch", "yaw")), f"Reflex during fixation {label}")
        if row["started"]:
            notice = row["started"]
            require(notice["type"] == "autonomousGestureStarted" and notice["gestureId"] == row["gesture"]
                    and all(notice[k] == source["neutral"][k] for k in
                            ("owner", "generation", "selectionSeq", "gestureId")), label)
            observed.append((i, row["gesture"]))
        if row["gesture"]:
            require(row["gesture"] == source["neutral"]["gestureId"], f"Stale gesture at {label}")
    require(observed == starts, f"Gesture acknowledgements {observed}, expected {starts}")
    onset = next(i for i, r in enumerate(inputs) if r["gaze"])
    response = next(i for i, r in enumerate(rows) if r["rx"] or r["ry"])
    require(response == onset + 5, f"First reaction {response}, input {onset}")
    peak = max(r["contact"] for r in rows)
    if rows[0]["pose"] == "cinema-chin":
        track = next(t for t in clips["cinema-chin"]["tracks"] if t["target"] == "contact.chinRight")
        require(abs(peak - max(k["value"][0] for k in track["keys"])) < 1e-5, "Wrong contact weight")
        held = [r for r in rows if abs(r["contact"] - peak) < 1e-5]
        print(f"  contact {peak:.4f} on {len(held)} frames, head gain {1 - .78 * peak:.4f},"
              f" max wrist error at peak {max(r['wristErrorMm'] for r in held):.6f} mm")
    print(f"  response {onset}->{response},"
          f" max feet {max(r['feetMm'] for r in rows):.4f} mm,"
          f" max wrist error {max(r['wristErrorMm'] for r in rows):.4f} mm,"
          f" max head step {max(r['headStepDeg'] for r in rows):.4f} deg")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("work", type=Path)
    parser.add_argument("--before-product", action="store_true")
    parser.add_argument("--chin-take", help="Separate full take for game-0")
    parser.add_argument("--motions", type=Path, default=Path(__file__).resolve().parents[4] /
                        "apps/runtime-player/assets/stage3d-motions")
    args = parser.parse_args()
    if not args.chin_take:
        final = args.work / "frames/game-0/chin-final/done"
        args.chin_take = "chin-final" if final.exists() else "product"
    clips = {p.stem: json.loads(p.read_text(encoding="utf8")) for p in (args.motions / "neutral").glob("*.json")}
    events = json.loads((args.work / "gaze/clips.js").read_text().removeprefix("const clips="))
    for name in ("game-0", "game-1", "game-2", "continuous"):
        root = args.work / "frames" / name
        inputs = json.loads((args.work / "inputs" / (name + ".json")).read_text(encoding="utf8"))
        starts = check_inputs(name, inputs, events, clips)
        if name != "continuous":
            stills(root / "legacy", len(inputs), "ps")
        if not args.before_product:
            dest = root / (args.chin_take if name == "game-0" else "product")
            print("  verifying", dest)
            stills(dest, len(inputs), "p" if name == "continuous" else "ps")
            if (dest / "approved.json").exists() or dest.name != "product":
                check_approval(dest, args.motions)
            check_trace(dest, inputs, starts, clips)
