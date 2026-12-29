"""Separate per-frame render submission, sender, control ACK, and device timings."""
import json
import struct
from collections import Counter
from math import ceil
from pathlib import Path
from statistics import mean
import sys


def stats(values):
    ordered = sorted(values)
    if not ordered:
        raise ValueError("No measurements")
    return [round(x, 3) for x in (mean(ordered), ordered[ceil(.95 * len(ordered))-1], ordered[-1])]


def input_stats(path, period):
    stamps = []
    with path.open("rb") as stream:
        while header := stream.read(24):
            seq, stamp, width, height = struct.unpack("<QQII", header)
            if seq != len(stamps)+1 or (width, height) != (1280, 720):
                raise ValueError("Unexpected recording")
            stream.seek(3 * width * height, 1)
            stamps.append(stamp)
        if stream.tell() != path.stat().st_size:
            raise ValueError("Truncated recording")
    gaps = sorted(b-a for a, b in zip(stamps, stamps[1:]))
    return dict(hz=round(len(stamps)*1e6/period, 3), frames=len(stamps),
                medianGapMs=gaps[(len(gaps)-1)//2]/1000,
                p95GapMs=gaps[ceil(.95*len(gaps))-1]/1000,
                belowCapInterval=sum(gap < 33334 for gap in gaps))


def summarize(folder):
    data = json.loads((folder / "load.json").read_text())
    inference = json.loads((folder / "estimate.json").read_text())
    if inference["inferred"] <= 0 or inference["inferred"] + inference["skipped"] != inference["published"]:
        raise ValueError("Incomplete native results")
    def times(kind):
        path = folder / ("timings.%d.%s.csv" % (data["pid"], kind))
        output = []
        for line in path.read_text().splitlines()[1:]:
            ticks, hz, *fields = map(int, line.split(","))
            if kind == "render" and fields[1:] != [1080, 1920, 0]:
                raise ValueError("Unexpected output")
            if kind == "sender" and fields[1] != 0:
                raise ValueError("Incomplete sender timings")
            if kind == "sender" or fields[0]:
                output.append(round(ticks * 1e6 / hz))
        return output
    render, sender = times("render"), times("sender")
    captures = {seq: captured for _, seq, captured, _ in data["arrivals"]}

    def window(phase, start, end):
        def inside(us):
            return start <= us < end
        def stream(points):
            values = [p for p in points if inside(p)]
            intervals = [(b-a)/1000 for a, b in zip(values, values[1:])]
            return [round(len(values) * 1e6 / (end-start), 3), *stats(intervals)]
        cpu = [row for row in phase["cpu"] if inside(row["us"])]
        gpu = [row for row in phase["gpu"] if inside(row[0])]
        if min(len(cpu), len(gpu)) < .7 * ((end-start) / 1e6) or not all(row["obs"] for row in cpu):
            raise ValueError("Missing counter samples or OBS")
        result = dict(seconds=round((end-start)/1e6, 3), render=stream(render), sender=stream(sender),
                      faceAck=stream(data["faceAcks"]), cpu=stats(row["cpu"] for row in cpu),
                      gpu=stats(row[1] for row in gpu), vram=stats(row[2] for row in gpu))
        if phase["label"] == "on":
            arrivals = [row for row in data["arrivals"] if inside(row[0])]
            acks = [(t, seq) for t, seq in data["acknowledgements"] if inside(t)]
            sequences = [row[1] for row in arrivals]
            arrival_times = {seq: t for t, seq, *_ in data["arrivals"]}
            result.update(received=stream(row[0] for row in arrivals),
                          seqSteps=dict(Counter(b-a for a, b in zip(sequences, sequences[1:]))),
                          sameAckIds=sequences == [seq for _, seq in acks],
                          childToHostMs=stats((row[0]-row[2]-row[3])/1000 for row in arrivals),
                          hostToAckMs=stats((t-arrival_times[seq])/1000 for t, seq in acks),
                          handAck=stream(t for t, _ in acks),
                          arrivalMs=stats((row[0]-row[2])/1000 for row in arrivals),
                          ackMs=stats((t-captures[seq])/1000 for t, seq in acks))
        elif any(inside(t) for t, _ in data["acknowledgements"]):
            raise ValueError("Unexpected hand data")
        return result
    report = dict(source=input_stats(folder.parent / "wave.rgb", data["period"]),
                  native=inference, totalReceived=len(data["arrivals"]),
                  totalHandAck=len(data["acknowledgements"]))
    for phase in data["phases"]:
        start, end = phase["start"], phase["end"]
        report[phase["label"]] = window(phase, start, end)
        if phase["label"] == "on" and end-start >= 6 * data["period"]:
            span = 3 * data["period"]
            report["first"] = window(phase, start, start+span)
            report["last"] = window(phase, end-span, end)
    return report


if __name__ == "__main__":
    summary = summarize(Path(sys.argv[1]))
    print(json.dumps(summary, indent=None))
