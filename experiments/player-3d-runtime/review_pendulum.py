"""Measure the two fixed poses separately from the seven recorded takes."""
import argparse
import json
import math

from motion import OUTPUT
from review_dynamics import rows
from review_motion import require

BASE = OUTPUT.parent / "dynamics-hair"
TRIALS = (156, 288)
MODES = ("loose", "pendulum")


def hold(root):
    data = rows(root / "held.csv")
    require(len(data) == len(TRIALS) * 2 * (26 + 181 + 1), "Incomplete hold data")
    baseline = [r for r in rows(BASE / "samples.csv") if r["segment"] == "2"]
    stable = [k for k in data[0] if k.startswith(("body_", "face_", "tie_"))]
    summary = {}
    for stop in TRIALS:
        summary[stop] = {}
        settled = [r for r in data if int(r["stop"]) == stop and float(r["offset"]) == 12]
        require(len(settled) == 2, "Missing rest reference")
        require(all(settled[0][k] == settled[1][k] for k in settled[0]
                    if k.startswith("hair_") and k.endswith(("_x", "_y", "_z"))), "Changed rest shape")
        for mode in MODES:
            clip = [r for r in data if int(r["stop"]) == stop and r["variant"] == mode]
            require(len(clip) == 208, "Missing variant")
            for r in clip:
                index = int(r["index"])
                require(abs(float(r["stamp"]) - float(baseline[index]["time"])) < .00001, "Wrong source stamp")
                require(all(r[k] == baseline[index][k] for k in stable), "Non-hair output changed")
                if mode == "loose" and float(r["offset"]) <= 0:
                    require(all(r[k] == baseline[index][k] for k in r if k.startswith("hair_")), "Wrong baseline")
                if float(r["offset"]) >= 0:
                    require(index == stop, "Unfrozen input")
            paused = clip[26:-1]
            for frame in range(87):
                for view in ("frames", "rear"):
                    require((root / view / f"{mode}-{stop}-{frame:03d}.jpg").is_file(), "Missing held image")
            summary[stop][mode] = {}
            for key in ("hair_lock_l_x", "hair_lock_r_x", "hair_fall_x"):
                center = float(clip[-1][key])
                delta = [1000 * (float(r[key]) - center) for r in paused]
                peaks = [(round(i / 60, 3), round(delta[i], 3)) for i in range(1, len(delta) - 1)
                         if (delta[i] - delta[i - 1]) * (delta[i + 1] - delta[i]) <= 0
                         and abs(delta[i]) >= 1 and delta[i - 1] != delta[i]]
                crossings = [round(i / 60, 3) for i in range(1, len(delta)) if delta[i - 1] * delta[i] < 0]
                summary[stop][mode][key] = {"atStopMm": delta[0], "peaks": peaks[:4], "crossings": crossings[:4],
                                             "atThreeSecondsMm": delta[-1]}
                if mode == "pendulum":
                    require(len(crossings) >= 2 and len(peaks) >= 2 and
                            peaks[0][1] * delta[0] < 0 and peaks[0][1] * peaks[1][1] < 0 and
                            abs(peaks[0][1]) > abs(peaks[1][1]) > 5, f"No decaying swing {key}")
                    require(all(math.isfinite(v) for v in delta), f"Invalid offset {key}")
                    require(abs(delta[-1]) < 3, f"Residual motion {key}")
    (root / "hold.json").write_text(json.dumps(summary, indent=2))
    print("PASS fixed body/face/tie", len(stable), "columns,", len(data), "rows")
    print(summary)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["dynamics-pendulum", "dynamics-pendulum-preview", "pendulum-hold"])
    mode = parser.parse_args().mode
    if mode == "pendulum-hold":
        hold(OUTPUT.parent / mode)
    else:
        from review_hair import compare
        compare(mode, BASE, "loose", "pendulum")
