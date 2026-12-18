"""Verify calibrated motion, first-frame transitions and the actual Unity JPEG renders."""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

from replay import HERE, PHASE3, baseline


def pixels(path):
    with Image.open(path) as image:
        return np.array(image, dtype=np.int16)


def mae(a, b):
    return float(np.abs(a - b).mean())


def check_reference(off):
    # Phase 3's integrated Unity build, using the same stage model and projection.
    reference = PHASE3 / "motion/replay/local/w2-02"
    for name in ["completed", "dynamics-pendulum/samples.csv", "dynamics-pendulum/profile.csv",
                 "pendulum-hold/held.csv"]:
        assert (off / name).read_bytes() == (reference / name).read_bytes(), name
    differences = []
    for group in ("dynamics-pendulum", "pendulum-hold"):
        for view in ("frames", "rear"):
            for path in (reference / group / view).glob("*.jpg"):
                other = off / group / view / path.name
                if path.read_bytes() == other.read_bytes():
                    differences.append(0)
                else:
                    differences.append(mae(pixels(path), pixels(other)))
    print("legacy OFF: 3 CSV identical, images / byte-identical / worst RGB MAE",
          len(differences), differences.count(0), max(differences), flush=True)
    assert len(differences) == 1501 and max(differences) < 0.1


def check_recordings(root):
    off, on = [root / ("recorded-" + mode) for mode in ("off", "on")]
    assert (on / "completed").read_bytes() == (off / "completed").read_bytes()
    for mode in (off, on):
        run = mode / "dynamics-pendulum"
        baseline.controls(run, mode / "pendulum-hold")
        profile = list(baseline.rows(run / "profile.csv"))
        assert len(profile) == 834 and not any(int(r["tie_mesh_overlap"]) for r in profile)
        print(mode.name, "tie minimum projected gap mm", min(float(r["tie_mesh_gap_mm"]) for r in profile))
    fixed = ["body_missing_s", "body_breath", "body_tuck_deg", "body_hips_pitch", "body_spine_pitch",
             "body_chest_pitch", "body_neck_pitch", "body_head_pitch"]
    flipped = ["body_chest_yaw", "body_chest_roll", "body_neck_yaw", "body_neck_roll",
               "body_head_yaw", "body_head_roll", "face_yaw_deg"]
    count = tracked = 0
    for a, b in zip(*(baseline.rows(m / "dynamics-pendulum/samples.csv") for m in [off, on]), strict=True):
        count += 1
        tracked += int(a["tracked"])
        assert all(a[k] == b[k] for k in a if k in fixed or k.startswith("face_") and k not in flipped
                   or not k.startswith(("body_", "face_", "hair_", "tie_"))), count
        assert all(float(a[k]) == -float(b[k]) for k in flipped), count
        if count in (805, 940, 4172, 4898):
            print("sample", count, "ON roll, R-L shoulder mm, eye yaw", b["body_head_roll"],
                  round(1000 * (float(b["body_shoulder_r_y"]) - float(b["body_shoulder_l_y"])), 3), b["face_yaw_deg"])
    assert (count, tracked) == (5699, 5022)
    print("matched raw inputs, fixed channels and signed changes", count, "tracked", tracked, flush=True)
    check_reference(off)


def check_probes(root):
    tables = {}
    images = {}
    for mode in ("off", "on"):
        run = root / ("probe-" + mode) / "dynamics-pendulum"
        table = {int(r["segment"]): r for r in baseline.rows(run / "samples.csv")}
        assert len(table) == 15
        tables[mode] = table
        shots = images[mode] = {n: pixels(run / "frames" / f"{n}-0089.jpg") for n in table}
        # Locate red irises above the mouth. Compare the midpoint of both red extents
        # and the vertical separation of the left/right red clusters on the screen.
        centers, slopes = {}, {}
        for segment in range(1, 10):
            r, g, b = shots[segment][261:330].transpose(2, 0, 1)
            y, x = np.where((r > 75) & (r-g > 37) & (r-b > 29) & (g < 100))
            assert x.size > 150
            center = centers[segment] = (int(x.min()) + int(x.max())) / 2
            slopes[segment] = float(y[x > center].mean() - y[x < center].mean())
        sign = 1 if mode == "on" else -1
        for pair, minimum in [(2, 15), (6, 2), (8, 25)]:
            assert sign * (centers[pair] - centers[1]) > minimum
            assert sign * (centers[pair+1] - centers[1]) < -minimum
        for i in (4, 5):
            shoulder = float(table[i]["body_shoulder_r_y"]) - float(table[i]["body_shoulder_l_y"])
            side = sign * (-1 if i == 4 else 1)
            assert slopes[i] * side > 15 and shoulder * side > .01
        # The white badge remains on the screen-right side of the dark cap.
        y, x = np.where(shots[1][180:210].min(axis=2) > 235)
        assert len(x) > 40 and x.min() > centers[1] + 35
        print(mode, "iris midpoints", centers, "tilt pixels", round(slopes[4], 2), round(slopes[5], 2),
              "badge x", round(float(x.mean()), 2))
    for mode, opposite in [("on", "off"), ("off", "on")]:
        # A switch after 89 frames must match the other direction from frame one,
        # including nonzero speech, blink, vertical motion and breathing.
        switched = tables[mode][15]
        steady = tables[opposite][14]
        assert all(switched[k] == steady[k] for k in switched if k.startswith(("body_", "face_")))
        for k in ["face_blink", "face_a", "face_pitch_deg", "body_head_pitch", "body_breath", "body_tuck_deg"]:
            assert abs(float(switched[k])) > .01 and switched[k] == tables[mode][14][k]
        print("switch from", mode, "matched steady body/face in first rendered frame")
    # Same pose, opposite horizontal input. Both the asymmetric clothing and
    # hair should render in place. Vertical and depth probes use identical input.
    errors = []
    for i in range(1, 14):
        j = (i + 1 if i % 2 == 0 else i - 1) if 2 <= i <= 9 else i
        errors.append(mae(images["on"][i], images["off"][j]))
    print("probe worst RGB MAE", max(errors), flush=True)
    assert max(errors) < .1


if __name__ == "__main__":
    run = (HERE / "local" / sys.argv[1]).resolve()
    assert run.parent == HERE / "local" and run.name.startswith("replay-")
    check_probes(run)
    check_recordings(run)
