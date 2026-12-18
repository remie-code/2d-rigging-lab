"""Rebuild the summary from sender.csv and unmodified receiver observations."""
import csv
import json
import math
import statistics
import sys
from pathlib import Path

NAME = "RiggingLab-Pendulum-Probe"


def stats(values):
    values = sorted(values)
    if not values:
        return None
    n = len(values)
    return {"n": n, "mean": round(statistics.mean(values), 4),
            **{f"p{p}": round(values[math.ceil(n * p / 100) - 1], 4) for p in (50, 95, 99)},
            "max": round(values[-1], 4)}


def gaps(ticks, hz):
    intervals = [(b - a) * 1000 / hz for a, b in zip(ticks, ticks[1:])]
    return dict(ms=stats(intervals), over25=sum(t > 25 for t in intervals),
                over50=sum(t > 50 for t in intervals))


def decode(data):
    raw = bytes.fromhex(data)
    if len(raw) != 32 or any(b not in (0, 255) for b in raw):
        raise ValueError("marker")
    return sum((b > 0) << i for i, b in enumerate(raw))


def read_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    for row in rows:
        for key in ("qpc", "frequency", "frame", "enabled"):
            row[key] = int(row[key])
    return rows


def load_metrics(samples, hz):
    if len(samples) < 2:
        raise ValueError("Missing CPU samples")
    first, last = samples[0], samples[-1]
    duration = (last["qpc"] - first["qpc"]) / hz
    cpu = (last["cpu100ns"] - first["cpu100ns"]) / 1e7
    return dict(wallSeconds=round(duration, 4), cpuSeconds=round(cpu, 4),
                cpuCorePercent=round(100 * cpu / duration, 3),
                privateMiB=[round(s["private"] / 2**20, 2) for s in (first, last)],
                peakWorkingMiB=round(max(s["working"] for s in samples) / 2**20, 2))


def gpu_metrics(samples, start, end):
    selected = [s for s in samples if start <= s["qpc"] < end]
    return {k: stats(s[k] for s in selected) for k in
            ("gpuPercent", "memoryBusyPercent", "encoderPercent", "usedMiB")}


def continuity(rows, samples, events, hz):
    # Inspect each replay wrap separately, including the one after resumption.
    frames = [r for r in rows if r["event"] == "frame"]
    received = {}
    for event in events:
        if (event["name"], event["width"], event["height"]) != (NAME, 720, 840):
            continue
        if event["head"] != event["tail"]:
            continue
        try:
            received.setdefault(decode(event["head"]), event["qpc"])
        except ValueError:
            continue
    start = rows[0]["qpc"]
    wraps = []
    for a, b in zip(frames, frames[1:]):
        if str(a["segment"]) != "7" or str(b["segment"]) != "1":
            continue
        left, right = received.get(a["frame"]), received.get(b["frame"])
        wraps.append(dict(frame=b["frame"], atSeconds=round((b["qpc"]-start)/hz, 4),
                          updateMs=round((b["qpc"]-a["qpc"])*1000/hz, 4),
                          noticeMs=round((right-left)*1000/hz, 4) if left and right else None))
    first_off = next(r["qpc"] for r in rows if r["event"] == "off")
    before = [s for s in samples if s["qpc"] < first_off]
    def memory(sample):
        return dict(seconds=round((sample["qpc"]-start)/hz, 4),
                    **{k: round(sample[k]/2**20, 2) for k in ("working", "private")})
    return dict(wraps=wraps, memoryMiB=dict(first=memory(samples[0]), preOff=memory(before[-1]),
                last=memory(samples[-1]), peakWorking=memory(max(samples, key=lambda s: s["working"])),
                peakPrivate=memory(max(samples, key=lambda s: s["private"]))))


def summarize_leg(rows, leg, hz):
    if rows[0]["event"] != "start" or [r["event"] for r in rows[-2:]] != ["stop", "closed"]:
        raise ValueError("Missing start/stop/closed")
    if {r["frequency"] for r in rows} != {hz} or any(
            a["qpc"] > b["qpc"] for a, b in zip(rows, rows[1:])):
        raise ValueError("Inconsistent clock")
    active = False
    frames = []
    transitions = []
    for row in rows:
        if row["event"] in ("on", "off"):
            active = row["event"] == "on"
            transitions.append(row["event"])
        if row["event"] == "frame":
            if active != row["enabled"] or row["frame"] != leg["base"] + len(frames) + 1:
                raise ValueError("Unexpected frame ID or sender state")
            frames.append(row)
    expected = [] if leg["mode"] == "off" else ["on", "off"] * (2 if leg["cycle"] else 1)
    if transitions != expected:
        raise ValueError("Unexpected transitions")
    start, end = leg["samples"][0]["qpc"], leg["samples"][-1]["qpc"]
    measured = [r["qpc"] for r in frames if start <= r["qpc"] < end]
    if not measured:
        raise ValueError("No updates")
    return dict(mode=leg["mode"], pid=leg["pid"], updates=len(measured),
                updateFps=round(len(measured)*hz/(end-start), 3),
                updateIntervals=gaps(measured, hz), segments=sorted({r["segment"] for r in frames}),
                measureFromSeconds=round((start-rows[0]["qpc"])/hz, 4),
                load=load_metrics(leg["samples"], hz))


def reception(groups, events, hz):
    # Separate continuous runs so planned pauses never enter interval quantiles.
    by_id = {}
    phases = []
    for rows, launched in groups:
        for row in rows:
            if row["event"] == "on":
                phases.append(dict(launch=launched, on=row["qpc"], frames=[], notices=[]))
            if row["event"] == "frame" and row["enabled"]:
                if row["frame"] in by_id:
                    raise ValueError("Reused ID")
                by_id[row["frame"]] = row["qpc"], phases[-1]
                phases[-1]["frames"].append(row)
    faults = dict(identity=0, zero=0, split=0, invalid=0, unknown=0, order=0, duplicate=0)
    seen = set()
    high = 0
    for event in events:
        if (event["name"], event["width"], event["height"]) != (NAME, 720, 840):
            faults["identity"] += 1
            continue
        if event["zero"]:
            faults["zero"] += 1
            continue
        if event["head"] != event["tail"]:
            faults["split"] += 1
            continue
        try:
            frame = decode(event["head"])
        except ValueError:
            faults["invalid"] += 1
            continue
        now = event["qpc"]
        if frame not in by_id or by_id[frame][0] > now:
            faults["unknown"] += 1
            continue
        if frame in seen:
            faults["duplicate"] += 1
            continue
        if frame < high:
            faults["order"] += 1
        high = max(high, frame)
        seen.add(frame)
        sent, phase = by_id[frame]
        phase["notices"].append((now, (now-sent)*1000/hz, frame,
                                 event["connection"], event["elapsedMs"]))
    previous = None
    result = []
    for phase in phases:
        frames, notices = phase["frames"], phase["notices"]
        sent = [r["qpc"] for r in frames]
        received = [r[0] for r in notices]
        missing = [r["frame"] for r in frames if r["frame"] not in seen]
        if not received:
            raise ValueError("No valid reception after enabling sender")
        first_id, last_id = min(r[2] for r in notices), max(r[2] for r in notices)
        def since(t):
            return round((received[0]-t)*1000/hz, 4)
        result.append(dict(
            updates=len(sent), observed=len(received), missing=missing,
            missingBefore=sum(n < first_id for n in missing),
            missingInside=sum(first_id < n < last_id for n in missing),
            missingAfter=sum(n > last_id for n in missing),
            firstID=notices[0][2], lastID=notices[-1][2],
            connections=sorted({r[3] for r in notices}),
            spanSeconds=round((received[-1]-received[0])/hz, 4),
            updateIntervals=gaps(sent, hz), noticeIntervals=gaps(received, hz),
            readbackIntervals=gaps([r[4] for r in notices], 1000),
            updateToNoticeMs=stats(r[1] for r in notices),
            onToNoticeMs=since(phase["on"]), firstUpdateToNoticeMs=since(sent[0]),
            launchToNoticeMs=since(phase["launch"]),
            noticeGapMs=since(previous) if previous is not None else None))
        previous = received[-1]
    # watch elapsedMs is relative to a constant unknown origin. Subtract the
    # minimum offset to show excess pipe/scheduling delay above the fastest row.
    offsets = [e["qpc"]*1000/hz - e["elapsedMs"] for e in events]
    baseline = min(offsets)
    return dict(faults=faults, phases=result, excessNotifyMs=stats(x-baseline for x in offsets))


def report(root):
    plan = json.loads((root / "run.json").read_bytes())
    hz = plan["frequency"]
    legs, groups = [], []
    for leg in plan["legs"]:
        rows = read_csv(root.parent / leg["id"] / "sender.csv")
        legs.append(summarize_leg(rows, leg, hz))
        samples = leg["samples"]
        legs[-1]["gpu0"] = gpu_metrics(plan.get("gpu0", []), samples[0]["qpc"], samples[-1]["qpc"])
        if leg["mode"] == "marked":
            groups.append((rows, leg["launched"]))
    events = [json.loads(line) for line in (root / "events.jsonl").read_bytes().splitlines()]
    result = dict(frequency=hz, watchPid=plan["watchPid"], legs=legs,
                  gpu0BeforeLaunch=gpu_metrics(plan.get("gpu0", []), 0, plan["legs"][0]["launched"]),
                  alpha=plan["alpha"], reception=reception(groups, events, hz))
    phases = result["reception"]["phases"]
    for leg in plan["legs"]:
        if leg["cycle"]:
            rows = read_csv(root.parent / leg["id"] / "sender.csv")
            result["continuity"] = continuity(rows, leg["samples"], events, hz)
    result["complete"] = (len(groups) == 2 and len(phases) == 3
                          and plan.get("watchExit") == 0 and plan["alpha"]["pass"]
                          and all(leg["exit"] == 0 for leg in plan["legs"])
                          and result["gpu0BeforeLaunch"]["gpuPercent"] is not None
                          and all(leg["gpu0"]["gpuPercent"] is not None for leg in legs))
    (root / "summary.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    return result


if __name__ == "__main__":
    print(json.dumps(report(Path(sys.argv[1])), indent=2))
