"""Short, hidden Wave 4 functional test with recorded packets on localhost only."""
import base64
import csv
import json
import socket
import subprocess
import sys
import time
from contextlib import contextmanager

from motion import HERE, RECORDINGS
from receiver import verify

LOCAL = HERE / "local"
ENDPOINT = ("127.0.0.1", 51847)
verify.SENDER = "RiggingLab-W4-Remie3D"


def packets(segment):
    data = json.loads((RECORDINGS / f"{segment}.json").read_bytes())
    return [base64.b64decode(frame["raw"], validate=True) for frame in data["frames"]]


def stream(frames):
    start = time.perf_counter()
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as client:
        for i, frame in enumerate(frames):
            time.sleep(max(0, start + i / 60 - time.perf_counter()))
            client.sendto(frame, ENDPOINT)


@contextmanager
def reserve():
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as other:
        other.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        other.bind(ENDPOINT)
        yield


def command(root, action):
    temp = root / "command.tmp"
    temp.write_text(action)
    temp.replace(root / "command.txt")


@contextmanager
def run(root, index, batch=False):
    info = subprocess.STARTUPINFO()
    info.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    info.wShowWindow = subprocess.SW_HIDE
    args = [LOCAL / "build-live/RemieLive.exe", "-wave4-test", root.name, "-force-d3d11",
            "-screen-fullscreen", "0", "-screen-width", "600", "-screen-height", "796",
            "-logFile", root / f"player-{index}.log"]
    if batch:
        args.append("-batchmode")
    player = subprocess.Popen(args, startupinfo=info, creationflags=subprocess.CREATE_NO_WINDOW)
    events = root / "events.txt"

    def wait(text, timeout=4):
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            if events.exists() and text in events.read_text(encoding="utf-8").splitlines():
                return
            if player.poll() is not None:
                break
            time.sleep(.025)
        raise RuntimeError(f"Did not observe {text}")

    try:
        wait("WAITING", 15)
        yield wait
    finally:
        if player.poll() is None:
            command(root, "quit")
            player.wait(timeout=40)  # in-player watchdog also requests a clean exit
        if player.returncode:
            raise RuntimeError(f"Player exit code {player.returncode}")
        wait("CLOSED")
        with reserve():
            print("Port released", index)
        for name in ("events.txt", "motion.csv", "window.png", "sender.png"):
            if (root / name).exists():
                (root / name).rename(root / f"{index}-{name}")


def shot(root, wait, name):
    command(root, "shot")
    wait("SHOT")
    output = root / name
    output.mkdir()
    report = verify.verify(root / "sender.png", output, 3000)
    (output / "report.json").write_text(json.dumps(report, indent=2))
    if not report["pass"] or not report["alpha"]["partial"]:
        raise RuntimeError("Spout frame does not match the Unity target")
    print(name, report["alpha"], report["direct"])


def exercise():
    rest, roll, turn = packets(1), packets(2), packets(3)
    root = LOCAL / "live-test" / str(time.time_ns())
    root.mkdir(parents=True)
    print(root, flush=True)
    normal = LOCAL / "live/settings.json"
    original = normal.read_bytes() if normal.exists() else None
    with reserve():
        pass
    with run(root, 1) as wait:
        wait("START live=True calibrated=False sending=False")
        stream(rest[380:395])
        wait("TRACKED")
        command(root, "calibrate")
        stream(turn[75:85])
        wait("CANCELLED")
        if (root / "settings.json").exists():
            raise RuntimeError("Failed calibration modified settings")
        wait("UNTRACKED")
        stream(rest[395:405])
        command(root, "calibrate")
        stream(rest[405:475])
        wait("CALIBRATED")
        stream(roll[178:212])
        wait("SILENT")
        time.sleep(.65)
        stream(rest[480:510])
        command(root, "mode")
        wait("PLAYING 1")
        with reserve():  # replay released its socket; simulate a competing owner
            command(root, "mode")
            wait("FAILED")
            command(root, "mode")
            time.sleep(.18)
        command(root, "mode")
        time.sleep(.15)
        stream(rest[510:531])
        command(root, "sender")
        wait("SENDER True")
        stream(rest[531:580])
        shot(root, wait, "receiver")
    first = (root / "1-events.txt").read_text().splitlines()
    if first.count("TRACKED") < 4 or first.count("WAITING") != 2 or first.count("REPLAY") != 2:
        raise RuntimeError(f"Missing recovery: {first}")
    saved = json.loads((root / "settings.json").read_text())
    if not (saved["live"] and saved["calibrated"] and saved["sending"]):
        raise RuntimeError("Unable to save settings")
    with run(root, 2) as wait:
        wait("START live=True calibrated=True sending=True")
        stream(roll[175:207])
        wait("TRACKED")
        shot(root, wait, "reconnected")
        command(root, "sender")
        wait("SENDER False")
    saved["sending"] = False
    if saved != json.loads((root / "settings.json").read_text()):
        raise RuntimeError("Calibration changed after restart")
    if original != (normal.read_bytes() if normal.exists() else None):
        raise RuntimeError("Runtime settings were modified")
    with (root / "1-motion.csv").open() as handle:
        rows = list(csv.DictReader(handle))
    loss = [r for r in rows if float(r["body_missing_s"]) > .35]
    if not loss or max(abs(float(r["body_head_roll"])) for r in rows) < 15:
        raise RuntimeError("Motion or loss not exercised")
    print("Max roll", max(abs(float(r["body_head_roll"])) for r in rows),
          "last lost roll", loss[-1]["body_head_roll"])
    print("PASS", root)


def window_only():
    root = LOCAL / "live-test" / str(time.time_ns())
    root.mkdir(parents=True)
    print(root, flush=True)
    with run(root, 1, batch=True) as wait:
        wait("START live=True calibrated=False sending=False")
        command(root, "mode")
        wait("PLAYING 1")
        command(root, "shot")
        wait("SHOT")
    print((root / "1-events.txt").read_text())


if __name__ == "__main__":
    if sys.argv[1:] == ["--window-only"]:
        window_only()
    else:
        exercise()
