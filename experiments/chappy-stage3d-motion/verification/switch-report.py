"""W6. Read local evidence without starting the host, Unity or the receiver."""
import json
import sys
import uuid
from pathlib import Path

sys.dont_write_bytecode = True
from acting import intervals, read_csv

BASE = Path(__file__).resolve().parents[3] / "apps/runtime-player/local/chappy-w6"
OPS = ["three", "disconnect", "crash", "two"]


def receive(path, events, phases):
    hz, = [x["hz"] for x in events if x["event"] == "receiver-clock"]
    polls = [x for x in events if x["event"] == "poll"]
    assert all(b["tick"] > a["tick"] for a, b in zip(polls, polls[1:]))
    assert [x["connection"] for x in phases] == list(range(1, 6))
    previous = None
    results = []
    for phase in phases:
        rows = [r for r in polls if r["connection"] == phase["connection"] and r["state"] == 3]
        ticks = [r["tick"] for r in rows]
        changes = [r["tick"] for r in rows[1:] if r["changed"]]
        captures = [r["file"] for r in rows if r["file"]]
        assert captures and len(changes) > 1
        for file in captures:
            data = (path / f"raw-{file}.rgba").read_bytes()
            assert len(data) == 540 * 640 * 4
            alpha = data[3::4]
            assert min(alpha) == 0 and max(alpha) == 255
        if previous is not None:
            assert any(previous < r["tick"] < ticks[0] and r["state"] == 0 for r in polls)
        results.append(dict(op=phase["op"], visible=len(rows), changes=len(changes), files=captures,
                            spacing=intervals(ticks, hz), changeSpacing=intervals(changes, hz),
                            betweenVisibleMs=(ticks[0]-previous)*1000/hz if previous else None))
        previous = ticks[-1]
    return results


def measure(path):
    build = json.loads((path / "build.json").read_text())
    assert build["wave"] == "w6" and (path / "result.txt").read_text() == "passed"
    events = [json.loads(line) for line in (path / "events.jsonl").read_text().splitlines()]
    def rows(kind):
        return [x for x in events if x["event"] == kind]
    phases = rows("verified")
    assert [x["op"] for x in phases] == ["initial", *OPS]
    assert [x["kind"] for x in phases] == ["2d", "3d", "3d", "3d", "2d"]
    assert all(x["sender"] == "RiggingLab-Stage-" + build["slotName"] and
               x["frame"] == phases[0]["frame"] for x in phases)
    assert phases[0]["transform"] == phases[-1]["transform"] != phases[1]["transform"]
    assert all(x["transform"] == phases[1]["transform"] for x in phases[1:4])
    assert [x["event"] for x in events if x["event"] in {"spawn","configure","inject","retry","exit"}] == [
        "spawn","configure","inject","exit","spawn","configure","inject","exit","retry","spawn","configure","exit"]
    assert [x["pid"] for x in rows("spawn")] == [x["pid"] for x in rows("exit")]
    assert [x["pid"] for x in rows("inject")] == [x["pid"] for x in rows("spawn")[:2]]
    cockpit = [x["detail"] for x in rows("cockpit")]
    versions = [x for x in cockpit if x["event"] in {"hello", "capabilities"}]
    assert [(x["bodyRevision"], x["pairs"]) for x in versions] == [(n, 63 if n%2 else 0) for n in range(1,10)]
    assert sum(x["event"] == "hello" for x in cockpit) == 1
    assert [(x["op"],x["omitted"],x["result"]) for x in cockpit if x["event"] == "stale"] == [
        (op, missing, "rejected") for op in OPS for missing in [False,True]]
    sections = [x for x in cockpit if x["event"] == "section"]
    assert [x["generation"] for x in sections] == list(range(1,9))
    assert all(x["result"] == "accepted" for x in sections)
    assert [(x["index"], x["generation"], x["clipId"]) for x in rows("motion") if x["op"] == "play"] == [
        (i, n, sections[n-1]["clipId"]) for i in range(1,4) for n in (i*2, i*2+1)]
    starts = [x for x in cockpit if x["event"] == "started"]
    ends = [x for x in cockpit if x["event"] == "ended"]
    assert len(starts) == len(ends) == 8 and all(x["connection"] == 1 for x in ends)
    assert cockpit[-1]["event"] == "done" and cockpit[-1]["result"] == "ok"
    def mouth(index, lo, hi):
        source = rows("input") if index else rows("flat-input")
        vals = [x["open"] for x in source if x.get("index") == index and lo <= x["unixMs"] < hi and "open" in x]
        assert len(vals) >= 2 and max(vals) > min(vals), (index,lo,hi,len(vals))
        return dict(samples=len(vals), low=min(vals), high=max(vals))
    report = dict(mode=build["mode"], first=mouth(None, starts[0]["epochMs"], rows("action")[0]["unixMs"]),
                  accepted=[x["accepted"] for x in ends], steps=[])
    for i, op in enumerate(OPS):
        ack, = [x for x in cockpit if x["event"] == "resumed" and x["op"] == op]
        index = i+1 if i<3 else None
        empty, ready = versions[i*2+1:i*2+3]
        report["steps"].append(dict(op=op, emptyMs=ready["epochMs"]-empty["epochMs"],
            resumed=mouth(index, ack["epochMs"], ends[i*2]["epochMs"]),
            fresh=mouth(index, starts[i*2+1]["epochMs"], ends[i*2+1]["epochMs"])))
    if build["mode"] == "--live":
        report["receiver"] = receive(path, events, phases)
        unity = read_csv(path / "motion-3.csv")
        assert set(x["clipId"] for x in unity if x["clipId"]) == {"interest", "shared-laughter-partner-v1"}
        for name in ["Mouth", "Ink"]:
            peaks = {v: max(x[name+"_"+v] for x in unity) for v in "AIUEO"}
            assert min(peaks.values()) > 0
            report[name] = peaks
        inputs = {x["frameSeq"]: x["open"] for x in rows("input") if x["index"] == 3}
        for x in unity:
            assert all(x["Mouth_"+v] == x["Ink_"+v] for v in "AIUEO")
            if x["frameSeq"] >= 0:
                assert abs(sum(x["Mouth_"+v] for v in "AIUEO")/100 - inputs[x["frameSeq"]]) < 1e-5
        report["unityRows"] = len(unity)
    return report


if __name__ == "__main__":
    assert sys.argv[2:] in ([], ["--measure"])
    folder = BASE / str(uuid.UUID(sys.argv[1]))
    data = json.dumps(measure(folder), indent=2)
    if len(sys.argv) == 2:
        with (folder / "switch-report.json").open("x", encoding="utf8") as out:
            out.write(data + "\n")
    print(data)
