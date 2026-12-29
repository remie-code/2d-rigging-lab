"""Build private deterministic JSONL inputs for the two independent Unity runs."""
from contextlib import contextmanager
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys
from threading import Timer

from recorded import adapters, HERE, REVISION, scan
from timeline import draw_times, exchange, require

BASE = Path("C:/workspace/remie/private/hand-tracking/product")
EXE = BASE / "A/w2/rtmw-trial.exe"
MODEL = EXE.with_name("end2end.onnx")
HASH = "68db326c5c6f3273456f803eae0faf5440478369f2c3ee67258d2f36512e8d76"


def private(run, product=None):
    ids = [run] if product is None else [run, product]
    require(all(re.fullmatch("[0-9a-f]{32}", item) for item in ids))
    subprocess.run(["pwsh.exe", "-NoProfile", "-NonInteractive", "-File", str(HERE / "private.ps1"), *ids],
                   check=True, capture_output=True, timeout=20)
    return BASE / "D" / run


def encode(data):
    return json.dumps(data, allow_nan=False, separators=(",", ":"))


def transform(rig, packets, frames):
    payload = encode(dict(rig=rig, faces=packets, frames=frames)).encode()
    result = subprocess.run(["node", str(HERE / "transform.mjs")], input=payload, capture_output=True,
                            timeout=60, check=True)
    data = json.loads(result.stdout)
    for expected, actual in ((packets, data["faces"]), (frames, data["frames"])):
        for a, b in zip(expected, actual, strict=True):
            require((a["seq"], a["t_us"]) == (b["seq"], b["t_us"]))
    return data["faces"], data["frames"]


def pair_rows(duration, faces, frames, native):
    require(len(frames) == len(native))
    v = f = 0
    latest = None
    for index, stamp in draw_times(duration):
        while f < len(faces) and faces[f]["t_us"] <= stamp:
            latest = faces[f]
            f += 1
        start = v
        while v < len(frames) and frames[v]["t_us"] <= stamp:
            require(native[v]["captureUs"] == frames[v]["t_us"] and native[v]["seq"] == frames[v]["seq"] + 1)
            v += 1
        common = dict(frame=index, tUs=stamp, face=latest)
        yield (dict(common, observations=frames[start:v]),
               dict(common, observations=[dict(observation=x, motionMirror=False) for x in native[start:v]]))
    require(f == len(faces) and v == len(frames))


@contextmanager
def trial(folder):
    child = subprocess.Popen([str(EXE), str(MODEL)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, cwd=folder, creationflags=subprocess.CREATE_NO_WINDOW)
    timer = Timer(240, child.kill)
    timer.start()
    try:
        yield child
        child.stdin.close()
        require(not child.stdout.read(1) and child.wait(timeout=10) == 0)
    finally:
        timer.cancel()
        if child.poll() is None:
            child.kill()
        child.wait()
        child.stdout.close()
        if not child.stdin.closed:
            child.stdin.close()


def difference(baseline, native):
    # Only common usable points. Count presence and held mismatches separately.
    result = {}
    for side in ("left", "right"):
        distances, changes = [], []
        for row, other in zip(baseline, native, strict=True):
            a, b = row["hybrid"][side], other[side]
            visible = any(p is not None for p in b["hand"])
            if a["hand_present"] != visible or bool(a.get("held")) != b["held"]:
                changes.append(row["seq"])
            for name in ("arm", "hand"):
                if name == "hand" and not a["hand_present"]:
                    continue
                for p, q in zip(a[name], b[name], strict=True):
                    if p and q:
                        distances.append(abs(complex(p["x"]-q["x"], p["y"]-q["y"])))
        distances.sort()
        result[side] = dict(changes=changes, count=len(distances), pixelQuantiles=[
            distances[round(q*(len(distances)-1))] for q in (.5, .95, 1)] if distances else [])
    return result


def run_pair(run):
    rec, replay = adapters()
    import directml
    import hybrid_load
    import numpy as np
    import stable

    job = private(run)
    ledger = json.loads(rec.read(job.parent / "w1-inputs.json"))
    require(ledger["experiment"] == REVISION and ledger["version"] == 1)
    require(sha256(rec.read(MODEL)).hexdigest() == HASH)
    rig = json.loads(rec.read(job / "rig.json"))
    # Redirect only the black-frame provider profile; keep the pinned inference functions intact.
    directml.GPU_DIR = job
    info = {}
    with rec.protected_root(False), hybrid_load.engines(4, backend="gpu", mode="rtmw", status=info) as engine:
        require(info["provider"] == "DmlExecutionProvider")
        for i in range(3):
            hybrid_load.infer_rtmw(engine, (i, i*50000, np.zeros((720,1280,3), dtype=np.uint8)))
        catalog = rec.catalog()
        for name in replay.SEGMENTS:
            print("Preparing", name, flush=True)
            folder = job / name
            folder.mkdir()
            faces, raw, native = [], [], []
            with trial(folder) as child:
                def consume(frame, rgb):
                    raw.append(hybrid_load.infer_rtmw(engine, (frame.seq, frame.t_us, rgb)))
                    native.append(exchange(frame, child.stdin, child.stdout))
                    require(native[-1]["ageUs"] == 0)

                entry = scan(rec, replay, name, catalog[name], consume, faces)
                require(entry == ledger["clips"][name])
            baseline = list(stable.stabilize_rtmw(raw))
            poses, arms = transform(rig, faces, baseline)
            with (folder / "left.jsonl").open("x", encoding="utf-8", newline="\n") as left, \
                    (folder / "right.jsonl").open("x", encoding="utf-8", newline="\n") as right:
                for l, r in pair_rows(entry["durationUs"], poses, arms, native):
                    left.write(encode(l) + "\n")
                    right.write(encode(r) + "\n")
                require(l["frame"] + 1 == entry["drawCount"])
            with (folder / "differences.json").open("x") as output:
                output.write(encode(difference(baseline, native)))
    with (job / "paired.json").open("x") as output:
        output.write(encode(dict(experiment=REVISION, modelSha256=HASH,
                                 cliSha256=sha256(rec.read(EXE)).hexdigest(), provider=info)))


if __name__ == "__main__":
    try:
        run_pair(sys.argv[1])
    except Exception as exc:
        import traceback
        print("Pair generation failed:", type(exc).__name__,
              [item.lineno for item in traceback.extract_tb(exc.__traceback__)])
        raise SystemExit(1)
    print("All eight input pairs prepared.")
