"""Read-only Phase 3 comparison against the reviewed offline pendulum replay."""
import argparse
import csv
import hashlib
import json
import math
from pathlib import Path
from statistics import median
import sys

RUNTIME = Path(__file__).resolve().parents[2] / "player-3d-runtime"
sys.dont_write_bytecode = True
sys.path.insert(0, str(RUNTIME))
import motion  # Reuse the standard-library tracking decoder only. Never call stage().

CONTROLS = ("sources.json", "input.csv", "neutral.csv", "stills.csv", "clips.csv", "rear.csv")
STOPS = (156, 288)
FIXED = ("body_", "face_", "tie_")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def rows(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream, strict=True)
        names = reader.fieldnames
        require(names and len(names) == len(set(names)), f"{path}: missing or duplicate header")
        yield from reader


def digest(root, names):
    result = hashlib.sha256()
    for name in sorted(names):
        data = (root / name).read_bytes()
        result.update(name.encode() + b"\0" + hashlib.sha256(data).digest())
    return result.hexdigest()


def controls(run, hold):
    require(digest(run, CONTROLS) == "06374dafc02d730eb6144587bb00bc79a6472b2f51f7a3d63fa371d608b0480d",
            f"{run}: changed source, calibration, input or shot list")
    for name in CONTROLS[:3]:
        require((run / name).read_bytes() == (hold / name).read_bytes(), f"{hold}: mismatched {name}")


def recordings(run, samples):
    sources = json.loads((run / "sources.json").read_bytes())
    inputs = zip(rows(run / "input.csv"), samples, strict=True)
    shots = []
    for segment in range(1, 8):
        data, sha = motion.read(segment)
        require(sha == sources[str(segment)], f"recording {segment}: source mismatch")
        keys = sorted(data[0][3])
        fields = [*motion.AXES, *keys]
        if segment == 1:
            neutral, = rows(run / "neutral.csv")
            values = [axes + [w[k] for k in keys] for _, tracked, axes, w in data if tracked]
            require([float(neutral[k]) for k in fields] == list(map(median, zip(*values))), "neutral")
        for index, (stamp, tracked, axes, weights) in enumerate(data):
            row, sample = next(inputs, (None, None))
            require(row is not None and all(sample[k] == v for k, v in row.items() if k != "capture")
                    and all(math.isfinite(float(v)) for v in sample.values()), f"samples.csv: {segment}-{index}")
            values = [segment, stamp, tracked, *axes, *(weights[k] for k in keys)]
            require([float(row[k]) for k in ("segment", "time", "tracked", *fields)] == values,
                    f"input.csv: {segment}-{index}")
            if row["capture"] == "1":
                shots.append((str(segment), str(index), row["time"]))
        print(f"recording {segment}: {len(data)} frames, {sum(r[1] for r in data)} tracked")
    require(next(inputs, None) is None, "extra input")
    return shots


def swings(held, samples):
    segment = [r for r in samples if r["segment"] == "2"]
    for stop in STOPS:
        clip = [r for r in held if int(r["stop"]) == stop]
        offsets = [i / 20 for i in range(-26, 0)] + [i / 60 for i in range(181)] + [12]
        for row, t in zip(clip, offsets, strict=True):
            index = int(row["index"])
            require(float(row["offset"]) == round(t, 6) and (t < 0 or index == stop), "hold timing")
            source = segment[index]
            require(all(row[k] == source[k] for k in row if k.startswith(FIXED)
                        or (t <= 0 and k.startswith("hair_"))), f"hold {stop} at {t}: pose mismatch")
        for strand in ("lock_l", "lock_r", "fall"):
            key = f"hair_{strand}_x"
            delta = [1000 * (float(r[key]) - float(clip[-1][key])) for r in clip[26:-1]]
            peaks = [(i / 60, b) for i, (a, b, c) in enumerate(zip(delta, delta[1:], delta[2:]), 1)
                     if (b - a) * (c - b) <= 0 and a != b]
            print(f"hold {stop} {strand}: " + ", ".join(f"{b:+.3f} mm @ {t:.3f}s" for t, b in peaks[:2])
                  + f", {delta[-1]:+.3f} mm @ 3s")


def compare(path, reference, prefixes):
    """Require identical row keys and stimuli before measuring per-column differences."""
    maxima = {}
    actual = rows(path)
    if path.name == "held.csv":
        actual = (r for r in actual if r["variant"] != "loose")
    for i, (a, b) in enumerate(zip(reference, actual, strict=True), 1):
        require(a.keys() == b.keys(), f"{path}: columns changed")
        for k, value in a.items():
            if not k.startswith(prefixes):
                require(value == b[k], f"{path} row {i}: changed {k}")
                continue
            diff = abs(float(value) - float(b[k]))
            require(math.isfinite(diff), f"{path} row {i}: invalid {k}")
            if diff > maxima.get(k, (0,))[0]:
                where = f"{a['stop']} + {a['offset']}" if "stop" in a else f"{a['segment']} @ {a['time']}"
                maxima[k] = diff, where
    for k, (diff, where) in maxima.items():
        print(f"{path.name}: {k} max abs delta {diff:g} at {where}s")
    return bool(maxima)


def check(candidate):
    run = RUNTIME / "local/dynamics-pendulum"
    hold = RUNTIME / "local/pendulum-hold"
    controls(run, hold)
    require(digest(run, ["samples.csv", "profile.csv"]) ==
            "19290c4fda486d507f30d31aabca331eed8426486314b2077df8edbe88908c2d", "baseline replay CSV")
    require(digest(hold, ["held.csv"]) ==
            "dc97a021605a294e0b7baa10e14f209f7fb671cf3d57e60e9fa305e286b5cba1", "baseline hold CSV")
    samples = list(rows(run / "samples.csv"))
    shots = recordings(run, samples)
    profile = list(rows(run / "profile.csv"))
    require(shots == [(r["segment"], r["index"], r["time"]) for r in profile], "projection timing")
    print("tie: min gap (mm)", min(float(r["tie_mesh_gap_mm"]) for r in profile),
          "overlap", sum(int(r["tie_mesh_overlap"]) for r in profile))
    held = [r for r in rows(hold / "held.csv") if r["variant"] == "pendulum"]
    swings(held, samples)
    front = [f"frames/{s}-{int(i):04d}.jpg" for s, i, _ in shots]
    rear = [f"rear/pendulum-{r['segment']}-{int(r['index']):04d}.jpg" for r in rows(run / "rear.csv")]
    fixed = [f"{view}/pendulum-{s}-{i:03d}.jpg" for view in ("frames", "rear") for s in STOPS for i in range(87)]
    require(digest(run, front + rear) == "b74f634762557f7092e6bd7e8db435c91664280fc71c106a19269f34c850026a",
            "baseline replay images")
    require(digest(hold, fixed) == "b2fb89230ad80274c839ee529b43fdf82f257fd2bff73ce437d61f21461d2950",
            "baseline hold images")
    print(f"baseline verified: {len(samples)} rows, {len(front)} front, {len(rear)} rear, {len(fixed)} hold images")
    if candidate:
        new, stopped = candidate / run.name, candidate / hold.name
        controls(new, stopped)
        changed = compare(new / "samples.csv", samples, (*FIXED, "hair_"))
        changed |= compare(new / "profile.csv", profile, ("tie_",))
        changed |= compare(stopped / "held.csv", held, (*FIXED, "hair_"))
        print("candidate CSV differences" if changed else "candidate CSV identical at recorded precision")
        return 2 if changed else 0
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--compare", type=Path, help="candidate CSV root, with dynamics-pendulum and pendulum-hold")
    try:
        sys.exit(check(parser.parse_args().compare))
    except (OSError, ValueError, csv.Error, KeyError, TypeError, IndexError) as error:
        sys.exit(f"incomplete or incompatible evidence: {error}")
