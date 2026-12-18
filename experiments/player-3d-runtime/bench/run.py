"""Run the isolated replay-only Windows player with independent Spout receivers."""
import argparse
import csv
import json
import os
import subprocess
import sys
import time
from contextlib import contextmanager
from pathlib import Path
from threading import Thread

from counters import frequency, qpc, sample
from report import NAME, report

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))
from receiver import verify

LOCAL = HERE / "local"
PLAYER = LOCAL / "build-bench/RemieBench.exe"
WATCH = verify.PROBE.with_name("watch.exe")
SMI = Path(os.environ["SystemRoot"]) / "System32/nvidia-smi.exe"
verify.SENDER = NAME


def hidden(args, **kwargs):
    info = subprocess.STARTUPINFO()
    info.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    info.wShowWindow = subprocess.SW_HIDE
    return subprocess.Popen(args, startupinfo=info, creationflags=subprocess.CREATE_NO_WINDOW,
                            stdin=subprocess.DEVNULL, **kwargs)


def started(path, player):
    deadline = time.monotonic() + 30
    while player.poll() is None and time.monotonic() < deadline:
        if path.is_file():
            with path.open(encoding="utf-8-sig", newline="") as f:
                row = next(csv.DictReader(f), None)
                if row and row.get("event") == "start" and row.get("enabled") is not None:
                    return int(row["qpc"])
        time.sleep(.025)
    raise RuntimeError(f"No start event in {path}")


def play(root, plan, mode, seconds, cycle=None, base=0):
    run_id = f"{root.name}-{len(plan['legs'])}-{mode}"
    print(run_id, seconds, flush=True)
    log = root / f"{run_id}.log"
    directory = root.parent / run_id
    args = [PLAYER, "-batchmode", "-force-d3d11", "-screen-width", "320", "-screen-height", "240",
            "-logFile", log, "-bench-id", run_id, "-bench-mode", mode,
            "-bench-seconds", str(seconds), "-bench-base", str(base)]
    if cycle:
        args.extend(["-bench-cycle", cycle])
    hz = plan["frequency"]
    leg = dict(id=run_id, mode=mode, seconds=seconds, cycle=cycle,
               base=base, samples=[], launched=qpc())
    player = hidden(args, stdout=subprocess.DEVNULL)
    leg["pid"] = player.pid
    plan["legs"].append(leg)
    try:
        start = started(directory / "sender.csv", player)
        if mode == "still":
            path = directory / "sender.png"
            while not path.exists() and qpc() < start + (seconds - 1) * hz:
                time.sleep(.05)
            time.sleep(.25)
            output = root / "capture"
            output.mkdir()
            plan["alpha"] = verify.verify(path, output, 3000)
            if not plan["alpha"]["pass"] or not plan["alpha"]["alpha"]["partial"]:
                raise ValueError("Alpha mismatch")
        first = 3 if seconds >= 20 else 1
        for t in range(first, seconds):
            time.sleep(max(0, (start + t * hz - qpc()) / hz))
            if player.poll() is not None:
                raise RuntimeError(f"Player stopped early: {log}")
            leg["samples"].append(sample(player))
    finally:
        leg["exit"] = player.wait(timeout=seconds + 30)
        leg["exited"] = qpc()
        save(root, plan)
    if leg["exit"]:
        raise RuntimeError(f"Player exited {leg['exit']}: {log}")
    contents = log.read_text(encoding="utf-8", errors="replace")
    if any(x in contents for x in ("Exception", "Shader error", "Releasing render texture")):
        raise RuntimeError(f"Check player log: {log}")


def save(root, plan):
    (root / "run.json").write_text(json.dumps(plan, indent=2), encoding="utf-8")


def observe(watch, output, errors):
    try:
        for line in watch.stdout:
            received = qpc()
            event = json.loads(line)
            event["qpc"] = received
            output.write(json.dumps(event) + "\n")
    except Exception as exc:
        errors.append(exc)


def marked(root, plan, smoke):
    duration, cycle, restart = (7, "3,5", 4) if smoke else (192, "184,186", 7)
    timeout = duration + restart + 20
    errors = []
    with (root / "watch.log").open("wb") as log, (root / "events.jsonl").open("w") as output:
        watch = hidden([WATCH, NAME, str(timeout * 1000)], stdout=subprocess.PIPE, stderr=log)
        plan["watchPid"] = watch.pid
        thread = Thread(target=observe, args=(watch, output, errors))
        thread.start()
        try:
            time.sleep(.5)
            play(root, plan, "marked", duration, cycle, 0x12340000)
            time.sleep(1)
            play(root, plan, "marked", restart, base=0x56780000)
            if watch.poll() is not None:
                raise RuntimeError("watch ended before player shutdown")
        finally:
            plan["watchExit"] = watch.wait(timeout=timeout+5)
            thread.join()
            watch.stdout.close()
            save(root, plan)
    if errors or plan["watchExit"]:
        raise RuntimeError(f"Check watch.log: {errors}")


def observe_gpu(monitor, samples, errors):
    try:
        for line in monitor.stdout:
            at = qpc()
            stamp, index, gpu, memory, encoder, used = (x.strip() for x in line.decode("ascii").split(","))
            if index != "0":
                raise ValueError("Unexpected GPU index")
            samples.append(dict(qpc=at, timestamp=stamp, gpuPercent=int(gpu),
                                memoryBusyPercent=int(memory), encoderPercent=int(encoder),
                                usedMiB=int(used)))
    except Exception as exc:
        errors.append(exc)


@contextmanager
def gpu_monitor(root, plan, baseline):
    args = [SMI, "--id=0", "--loop-ms=1000", "--format=csv,noheader,nounits",
            "--query-gpu=timestamp,index,utilization.gpu,utilization.memory,utilization.encoder,memory.used"]
    errors = []
    monitor = hidden(args, stdout=subprocess.PIPE)
    thread = Thread(target=observe_gpu, args=(monitor, plan["gpu0"], errors))
    thread.start()
    try:
        time.sleep(baseline)
        if not plan["gpu0"] or errors:
            raise RuntimeError(f"Missing GPU baseline: {errors}")
        yield
    finally:
        # nvidia-smi loop has no duration option. Stop only our own child via its handle.
        if monitor.poll() is None:
            monitor.terminate()
        monitor.wait(timeout=5)
        thread.join()
        monitor.stdout.close()
        save(root, plan)
    if errors:
        raise RuntimeError(f"GPU monitor failed: {errors}")


def run(smoke):
    for exe in (PLAYER, WATCH, verify.PROBE, SMI):
        if not exe.is_file():
            raise FileNotFoundError(exe)
    root = LOCAL / "bench" / f"{'smoke' if smoke else 'full'}-{time.time_ns()}"
    root.mkdir(parents=True)
    print(root, flush=True)
    plan = dict(frequency=frequency(), legs=[], name=NAME, gpu0=[])
    with gpu_monitor(root, plan, 3 if smoke else 11):
        for mode in (["off", "plain"] if smoke else ["off", "plain", "plain", "off"]):
            play(root, plan, mode, 4 if smoke else 24)
        play(root, plan, "still", 7)
        marked(root, plan, smoke)
    result = report(root)
    print(json.dumps(result["reception"]["faults"]), root / "summary.json")
    if not result["complete"]:
        raise RuntimeError("Incomplete run, inspect summary.json")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("profile", choices=["smoke", "full"])
    run(parser.parse_args().profile == "smoke")
