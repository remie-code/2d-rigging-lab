"""W3 read-only observations. The receiver, Cockpit and Unity share this host's epoch."""
import csv
import hashlib
import json
import math
import sys
import uuid
from pathlib import Path

sys.dont_write_bytecode = True
from video import VOWELS, render

BASE = Path(__file__).resolve().parents[3]
TITLES = {10: "振り向き", 11: "前傾", 19: "笑い E3", 34: "驚き", 45: "考え込み", 47: "苦笑"}
TAKES = {row["id"]: row["clipId"] for row in json.loads(
    (BASE / "experiments/chappy-stage3d-motion/catalog/takes.json").read_text(encoding="utf8")) if row["id"] in TITLES}
EDITOR = BASE / "tmp/chappy-w3-d"


def read_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        return [{k: v if k in ("clipId", "poseId", "gestureId") else float(v)
                 for k, v in row.items()} for row in csv.DictReader(f)]


def reference(scene, position, samples):
    path = EDITOR / "frames" / scene / "product/trace.csv"
    if not path.exists():
        return None
    expected = {"wry": 219, "rise-e3": 330, "release-e3": 420}.get(scene, 360)
    if len(path.read_bytes().splitlines()) != expected + 1:
        return None
    editor = read_csv(path)
    rows = [r for r in editor if r["playSeq"] == position]
    # The live clock is not locked to the Editor's 30 Hz clock. Compare common instants only.
    pairs = [(r, min(samples, key=lambda s: abs(s["clipMs"]-r["clipMs"]))) for r in rows]
    matched = [(r, s) for r, s in pairs if abs(r["clipMs"]-s["clipMs"]) <= 1000 / 30]
    assert matched, (scene, position)
    delta = {k: max(abs(a[k] - b[k]) for a, b in matched)
             for k in ("clipMs", "contact", "footSlipMm")}
    return dict(count=len(matched), editorSamples=len(rows), maxDelta=delta)


def compare_assets(root):
    log = EDITOR / "capture-product-.log"
    manifest = EDITOR / "model.stage3d.json"
    if not log.exists() or not manifest.exists():
        return None
    hashes = json.loads((root / "build.json").read_text())["hashes"]
    assets = BASE / "apps/runtime-player/assets"
    checks = {"manifest": manifest, **{"stage3d-motions/speech/" + clip + ".json":
              assets / "stage3d-motions/speech" / (clip + ".json") for clip in TAKES.values()}}
    profile = "stage3d-motions/profiles/" + hashes["bundle"] + ".json"
    checks[profile] = assets / profile
    return dict(logNamesSource=str(assets / "stage3d-motions") in log.read_text(encoding="utf8", errors="replace"),
                currentFilesMatch={key: file.exists() and hashlib.sha256(file.read_bytes()).hexdigest() == hashes[key]
                                   for key, file in checks.items()})


def trace_stalls(path, first, last):
    # Inspect the byte position of the last row written before a long rendering interval.
    lines = path.read_bytes().splitlines(keepends=True)
    offset = len(lines[0])
    stalls = []
    for a, b in zip(lines[1:], lines[2:]):
        t = int(a.split(b",", 1)[0])
        gap = int(b.split(b",", 1)[0]) - t
        if first <= t < last and gap > 100:
            stalls.append(dict(atMs=t-first, gapMs=gap, fromByte=offset, untilByte=offset+len(a)))
        offset += len(a)
    return stalls


def intervals(stamps, hz=1000):
    gaps = sorted(b-a for a,b in zip(stamps, stamps[1:]))
    return dict(p99Ms=gaps[math.ceil(.99*len(gaps))-1]*1000/hz, maxMs=gaps[-1]*1000/hz)


def examine_polls(polls, rows, captures, hz, anchor):
    # Both preview endpoints are receiver observations. Keep this window in QPC ticks.
    first, last = captures[0]["tick"], captures[-1]["tick"]
    observations = [r for r in polls if first <= r["tick"] <= last]
    assert observations[0]["tick"] == first and observations[-1]["tick"] == last
    def offset(tick):
        return (tick-first)*1000/hz

    visible = [r for r in observations if r["state"] == 3]
    assert {r["connection"] for r in observations} == {1}
    changed = [r["tick"] for r in visible if r["changed"]]
    times = [first, *changed, last]
    # Repeated images are valid reads. They alone cannot identify a stalled sender.
    spans = sorted(zip(times, times[1:]), key=lambda pair: pair[1]-pair[0], reverse=True)
    examples = []
    for a, b in spans[:5]:
        samples = [r for r in rows if anchor+offset(a) <= r["unixMs"] <= anchor+offset(b)]
        examples.append(dict(fromMs=offset(a), toMs=offset(b), visible=sum(a <= v["tick"] < b for v in visible),
                             unitySamples=len(samples), playSeq=sorted(set(r["playSeq"] for r in samples)),
                             inputSeq=sorted(set(r["frameSeq"] for r in samples))))
    return dict(count=len(observations), visible=len(visible), changed=len(changed),
                busy=sum(p["state"] == 1 for p in observations),
                absent=sum(p["state"] == 0 for p in observations),
                blank=sum(p["state"] == 2 for p in observations),
                firstTick=first, lastTick=last, durationMs=offset(last), firstChangeMs=offset(changed[0]),
                polls=intervals([r["tick"] for r in observations], hz),
                visibleIntervals=intervals([r["tick"] for r in visible], hz),
                changeIntervals=intervals(changed, hz), longestUnchanged=examples)


def measure(root, catalog=None):
    events = [json.loads(line) for line in (root / "events.jsonl").read_text().splitlines()]
    caps = next(e for e in events if e["event"] == "capabilities")
    owner = next(e["unixMs"] for e in events if e["event"] == "new-owner")
    captures = [e for e in events if e["event"] == "capture"]
    polls = [e for e in events if e["event"] == "poll"]
    saved = intervals([e["unixMs"] for e in captures])
    hz = next((e["hz"] for e in events if e["event"] == "receiver-clock"), None)
    received = anchor = None
    assert not polls or hz
    if hz:
        # QPC is read before the file write. Anchor it using the least delayed host observation.
        offsets = [(e["tick"]-captures[0]["tick"]) * 1000/hz for e in captures]
        received = intervals([e["tick"] for e in captures], hz)
        anchor = min(e["unixMs"]-dt for e,dt in zip(captures, offsets))
        if catalog:
            for p in polls:
                p["ms"] = anchor + (p["tick"]-captures[0]["tick"])*1000/hz
        captures = [dict(e, unixMs=round(anchor+dt), preview=bool(polls)) for e,dt in zip(captures,offsets)]
    first, last = captures[0]["unixMs"], captures[-1]["unixMs"]
    cues = [e["detail"] for e in events if e["event"] == "cockpit"]
    assert first <= cues[0]["epochMs"] < cues[-1]["epochMs"] <= last and cues[-1]["result"] == "ok"
    starts, plays, sections = ([e for e in cues if e["event"] == tag] for tag in ("started", "play", "section"))
    count = 63 if catalog else 16
    assert len(starts) == len(plays) == len(sections) == count
    pair = lambda e: (e["performanceId"], e["attentionTargetId"])
    mapping = {pair(e): e["clipId"] for e in caps["pairs"]}
    assert len(mapping) == (63 if catalog else 8) and set(map(pair, plays)) == set(mapping)
    if catalog:
        expected = {(row["performanceId"], target):row["clipId"] for row in catalog for target in row["targets"]}
        assert mapping == expected and len(set(mapping.values())) == 52
        assert len({k[0] for k in mapping}) == 44
        assert [pair(e) for e in plays] == list(expected)
        assert [e["take"] for e in starts] == [row["id"] for row in catalog for _ in row["targets"]]
        assert [(e["generation"], e["sectionIndex"]) for e in sections] == [(i//9+1, i%9) for i in range(count)]
    rows = read_csv(root / "motion.csv")
    peaks = {v: max(r["Mouth_" + v] for r in rows if a <= r["unixMs"] - owner <= b)
             for v, a, b in [("A", 100, 330), ("O", 610, 820)]}
    assert min(peaks.values()) > 10, peaks
    rows = [r for r in rows if first <= r["unixMs"] <= last]
    for r in rows:
        r["open"] = sum(r["Mouth_" + v] for v in VOWELS)
        assert 0 <= r["open"] <= 80.001, r
        assert all(r["Mouth_" + v] == r["Ink_" + v] for v in VOWELS)
    assert list(dict.fromkeys(r["playSeq"] for r in rows if r["playSeq"])) == list(range(1, count+1))
    summary = []
    for seq, (start, play, section) in enumerate(zip(starts, plays, sections), 1):
        samples = [r for r in rows if r["playSeq"] == seq]
        clip = mapping[pair(play)] if catalog else TAKES[start["take"]]
        assert mapping[pair(play)] == section["clipId"] == clip and section["result"] == "accepted"
        assert section["bodyRevision"] == caps["bodyRevision"] and start["scene"] == play["scene"]
        assert {r["clipId"] for r in samples} == {clip}
        assert max(r["open"] for r in samples) > 10
        held = [r for r in samples if r["contact"] == 1]
        at = samples[0]["unixMs"]
        info = dict(seq=seq, scene=start["scene"], take=start["take"], clip=clip, startMs=at-first,
                    requestedMs=start["durationMs"], lagMs=at-start["epochMs"], samples=len(samples),
                    clipMs=[samples[0]["clipMs"], samples[-1]["clipMs"]],
                    contact=[samples[0]["contact"], max(r["contact"] for r in samples), samples[-1]["contact"]],
                    wristHeldMm=max((r["wristErrorMm"] for r in held), default=None),
                    footMm=max(r["footSlipMm"] for r in samples),
                    stepsDeg={k: max(r[k+"StepDeg"] for r in samples) for k in ("hips", "chest", "head", "arm", "finger")})
        if catalog:
            assert start["sectionIndex"] == section["sectionIndex"]
            active = [p for p in polls if at <= p["ms"] <= samples[-1]["unixMs"] and p["state"] == 3]
            info.update(performanceId=play["performanceId"], target=play["attentionTargetId"],
                        generation=section["generation"], sectionIndex=section["sectionIndex"],
                        visible=len(active), changed=sum(p["changed"] for p in active),
                        peakMouth=max(r["open"] for r in samples),
                        lastMs=samples[-1]["unixMs"]-first)
            assert info["changed"] and not any(r["poseId"] or r["gestureId"] for r in samples), info
        elif seq == 2:
            assert held and samples[0]["contact"] == 1
            info.update(interruptMs=at-first-summary[0]["startMs"],
                        lastHeldMs=held[-1]["unixMs"]-at,
                        releasedMs=next(r["unixMs"]-at for r in samples if r["contact"] == 0))
        if not catalog and not start["scene"].startswith("repeat"):
            info["reference"] = reference(start["scene"], start["sectionIndex"]+1, samples)
        summary.append(info)
    report = dict(captures=len(captures), samples=len(rows), durationMs=offsets[-1] if hz else last-first,
                  ownerPeaks=peaks,
                  editorAssets=None if catalog else compare_assets(root),
                  continuous=examine_polls(polls, rows, captures, hz, anchor) if polls else None,
                  received=received, saved=saved, unity=intervals([r["unixMs"] for r in rows]),
                  traceStalls=trace_stalls(root / "motion.csv", first, last),
                  expiredMs=[r["unixMs"]-first for r in rows if r["frameSeq"] < 0],
                  longestUnityGapMs=max(b["unixMs"]-a["unixMs"] for a,b in zip(rows, rows[1:])),
                  unityGapsOver250Ms=[[a["unixMs"]-first, b["unixMs"]-first] for a,b in zip(rows,rows[1:])
                                      if b["unixMs"]-a["unixMs"] > 250],
                  longestGapMs=(received or saved)["maxMs"],
                  opening=max(r["open"] for r in rows), plays=summary)
    return report, captures, rows


if __name__ == "__main__":
    assert sys.argv[2:] in ([], ["--measure"])
    folder = BASE / "apps/runtime-player/local/chappy-w3" / str(uuid.UUID(sys.argv[1]))
    result, images, trace = measure(folder)
    print(json.dumps(result), flush=True)
    if not sys.argv[2:]:
        (folder / "report.json").write_text(json.dumps(result, indent=2), encoding="utf8")
        render(folder, images, [], trace, {v: TITLES[k] for k, v in TAKES.items()})
    # Keep the evidence available for diagnosing a failed run.
    assert not result["expiredMs"], result["expiredMs"]
    assert not result["unityGapsOver250Ms"], result["unityGapsOver250Ms"]
