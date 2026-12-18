"""Opt-in 110 second trial with a concurrent, independent 2D sender."""
import argparse
import json
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path
from threading import Event

from counters import frequency, qpc
from report import NAME, decode, gpu_metrics, load_metrics, read_csv, reception, summarize_leg
from run import HERE, LOCAL, WATCH, gpu_monitor, hidden, play, save

BASE = 0x34560000
COMMAND = ["node", "experiments/player-2d-spout/run.mjs", "soak", "60", "1080", "2", "sync", "60"]


def timestamp():
    start = qpc()
    utc_ms = time.time_ns() / 1e6
    end = qpc()
    return dict(qpc=(start+end)//2, utcMs=utc_ms, bracketTicks=end-start)


def read_markers(watch, file, ready, data):
    for line in watch.stdout:
        received = qpc()
        event = json.loads(line)
        event["qpc"] = received
        file.write(json.dumps(event) + "\n")
        if (not ready.is_set() and event["name"] == NAME and event["width"] == 720
                and event["height"] == 840 and event["head"] == event["tail"]):
            try:
                frame = decode(event["head"])
            except ValueError:
                continue
            if BASE < frame <= BASE + 110*120:
                data["first3d"] = received
                ready.set()


def run_node(root, ready, data):
    if not ready.wait(timeout=25):
        raise RuntimeError("No valid 3D frame before 2D launch")
    time.sleep(12)
    with (root / "2d.log").open("wb") as output:
        data["launch"] = timestamp()
        node = hidden(COMMAND, cwd=HERE.parents[1], stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        data["pid"] = node.pid
        for line in node.stdout:
            output.write(line)
            if line.startswith(b"Run directory "):
                data["directory"] = line.decode("utf-8").strip().removeprefix("Run directory ")
                print("2D", data["directory"], flush=True)
        data["exit"] = node.wait()
        data["exited"] = timestamp()
        node.stdout.close()
        if data["exit"]:
            raise RuntimeError("2D failed, see 2d.log")


def utc_tick(iso, aux):
    start, end = aux["launch"], aux["exited"]
    stamp = datetime.fromisoformat(iso).timestamp()*1000
    fraction = (stamp-start["utcMs"]) / (end["utcMs"]-start["utcMs"])
    if not 0 <= fraction <= 1:
        raise ValueError("2D time outside process lifetime")
    return round(start["qpc"] + fraction*(end["qpc"]-start["qpc"]))


def window(rows, events, samples, gpu, hz, start, end):
    frames = [r for r in rows if r["event"] == "frame" and start <= r["qpc"] < end]
    ids = {f["frame"] for f in frames}
    all_ids = {r["frame"] for r in rows if r["event"] == "frame"}
    selected = []
    for event in events:
        # Include valid notices by source ID even if the pipe delivers a few
        # milliseconds after the cut. Count malformed rows by observation time.
        try:
            frame = decode(event["head"])
        except ValueError:
            frame = None
        malformed = (event["head"] != event["tail"] or frame not in all_ids
                     or (event["name"], event["width"], event["height"]) != (NAME, 720, 840))
        in_window = start <= event["qpc"] < end if malformed else frame in ids
        if in_window:
            selected.append(event)
    rec = reception([([dict(event="on", qpc=start), *frames], start)], selected, hz)
    phase = rec["phases"][0]
    cpu = [s for s in samples if start <= s["qpc"] < end]
    return dict(fromQpc=start, toQpc=end, seconds=round((end-start)/hz, 4),
                receivedPercent=round(100*phase["observed"]/len(ids), 4),
                faults=rec["faults"], load=load_metrics(cpu, hz), gpu0=gpu_metrics(gpu, start, end),
                **{k: phase[k] for k in ("updates", "observed", "missing", "updateIntervals",
                                        "noticeIntervals", "readbackIntervals", "updateToNoticeMs")})


def summarize(root):
    plan = json.loads((root / "run.json").read_bytes())
    aux, leg, hz = plan["twoD"], plan["legs"][0], plan["frequency"]
    rows = read_csv(root.parent / leg["id"] / "sender.csv")
    events = [json.loads(s) for s in (root / "events.jsonl").read_bytes().splitlines()]
    report2 = json.loads((Path(aux["directory"]) / "summary.json").read_bytes())
    send = next(l for l in report2["legs"] if l["mode"] == "send")
    begin, end = [utc_tick(send[k], aux) for k in ("startUtc", "endUtc")]
    mid = send["channels"][0]["middle30s"]
    start, stop = aux["launch"], aux["exited"]
    windows = dict(before=(leg["samples"][0]["qpc"], start["qpc"]), sending=(begin, end),
                   middle30=(utc_tick(mid["approximateStartUtc"], aux),
                             utc_tick(mid["approximateEndUtc"], aux)),
                   after=(stop["qpc"], rows[-2]["qpc"]))
    summary = dict(watchPid=plan["watchPid"], twoD=aux, leg=summarize_leg(rows, leg, hz),
                   wallMinusQpcMs=stop["utcMs"]-start["utcMs"]-(stop["qpc"]-start["qpc"])*1000/hz,
                   all=reception([(rows, leg["launched"])], events, hz),
                   windows={name: window(rows, events, leg["samples"], plan["gpu0"], hz, a, b)
                            for name, (a, b) in windows.items()})
    (root / "summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(root / "summary.json")


def run():
    root = LOCAL / "bench" / f"overlap-{time.time_ns()}"
    root.mkdir(parents=True)
    print(root, flush=True)
    ready = Event()
    data = dict(command=COMMAND)
    plan = dict(frequency=frequency(), name=NAME, gpu0=[], legs=[])
    with gpu_monitor(root, plan, 3), ThreadPoolExecutor(max_workers=2) as pool, \
            (root / "watch.log").open("wb") as log, (root / "events.jsonl").open("w") as output:
        watch = hidden([WATCH, NAME, "125000"], stdout=subprocess.PIPE, stderr=log)
        plan["watchPid"] = watch.pid
        receiver = pool.submit(read_markers, watch, output, ready, data)
        node = pool.submit(run_node, root, ready, data)
        try:
            time.sleep(.5)
            play(root, plan, "marked", 110, base=BASE)
            if watch.poll() is not None:
                raise RuntimeError("watch ended before player shutdown")
        finally:
            plan["watchExit"] = watch.wait(timeout=130)
            receiver.result()
            watch.stdout.close()
            try:
                node.result()
            finally:
                plan["twoD"] = data
                save(root, plan)
        if plan["watchExit"]:
            raise RuntimeError("Check watch.log")
    summarize(root)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, help="Reprocess an existing overlap run only")
    args = parser.parse_args()
    if args.report:
        summarize(args.report)
    else:
        run()
