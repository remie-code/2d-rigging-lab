"""Run the dedicated Unity replay on the original seven clips and isolated axis probes."""
import csv
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
PHASE3 = ROOT / "experiments/player-stage-phase3"
MODEL = PHASE3 / "export/local/model/model.stage3d.json"
BUILD = ROOT / "apps/player-3d/local/build-replay"
sys.dont_write_bytecode = True
sys.path.insert(0, str(PHASE3 / "motion"))
import baseline


def probes(run):
    neutral, = baseline.rows(baseline.RUNTIME / "local/dynamics-pendulum/neutral.csv")
    neutral = dict.fromkeys(neutral, 0)
    neutral.update(segment=1, tracked=1, head_x=4, head_y=179, head_z=-179,
                   position_x=.03, position_y=.02, position_z=-.08,
                   leftEye_x=-2, rightEye_x=3, leftEye_y=7, rightEye_y=-3)
    with (run / "neutral.csv").open("x", newline="") as output:
        writer = csv.DictWriter(output, fieldnames=list(neutral))
        writer.writeheader()
        writer.writerow(neutral)
    (run / "rear.csv").write_text("segment,index\n")
    # Segment 1 rests. Each following pair is positive then negative about a nonzero center.
    axes = [dict(head_y=24), dict(head_z=21), dict(leftEye_y=21, rightEye_y=19),
            dict(position_x=.11), dict(head_x=14), dict(position_z=.12)]
    with (run / "input.csv").open("x", newline="") as output:
        writer = csv.DictWriter(output, fieldnames=["capture", *neutral, "reverseDirection"])
        writer.writeheader()
        for segment in range(1, 16):
            row = dict(neutral, segment=segment)
            if segment >= 14:
                # Identical motion, except probe 15 switches direction on its final frame.
                row.update(head_x=16, head_y=-161, head_z=163, position_x=.11,
                           position_y=-.02, position_z=.04, eyeBlink_L=.38, eyeBlink_R=.38,
                           jawOpen=.61, mouthFunnel=.14, leftEye_y=18, rightEye_y=11, leftEye_x=7)
            elif segment > 1:
                for key, value in axes[(segment - 2) // 2].items():
                    row[key] += value if segment % 2 == 0 else -value
                    if key in ("head_y", "head_z"):
                        row[key] = (row[key] + 180) % 360 - 180
            for i in range(90):
                writer.writerow(dict(row, time=(i + 1) / 60, capture=int(i == 89),
                                     reverseDirection=int(segment == 15 and i == 89)))


def replay(root, probe, mirror):
    run = root / "dynamics-pendulum"
    for folder in (run, root / "pendulum-hold"):
        for view in ("frames", "rear"):
            (folder / view).mkdir(parents=True)
        if not probe:
            for name in (baseline.CONTROLS if folder == run else baseline.CONTROLS[:3]):
                shutil.copyfile(baseline.RUNTIME / "local" / folder.name / name, folder / name)
    if probe:
        probes(run)
    (root / "prepared").touch(exist_ok=False)
    args = [BUILD / "Stage3D.exe", "-batchmode", "-force-d3d11", "-stageMotionReplay", root,
            "-stageModel", MODEL, "-logFile", root / "player.log"]
    if probe:
        args.append("-stageMotionProbe")
    if mirror:
        args.append("-stageMotionMirror")
    subprocess.run(args, check=True, timeout=180, creationflags=subprocess.CREATE_NO_WINDOW)
    assert (root / "completed").read_text().strip() == json.loads(MODEL.read_bytes())["sha256"]
    log = (root / "player.log").read_text(encoding="utf-8", errors="replace")
    assert f"[MotionReplay] motionMirror={mirror} synthetic={probe}" in log
    print("completed", root.name, flush=True)


if __name__ == "__main__":
    baseline.check(None)
    local = HERE / "local"
    local.mkdir(exist_ok=True)
    assert local.resolve() == local and BUILD.resolve() == BUILD and MODEL.resolve() == MODEL
    root = Path(tempfile.mkdtemp(prefix="replay-", dir=local))
    print(root, flush=True)
    for file in [BUILD / "Stage3D.exe", BUILD / "Stage3D_Data/Managed/Assembly-CSharp.dll"]:
        print(file.name, hashlib.sha256(file.read_bytes()).hexdigest(), flush=True)
    for probe in [True, False]:
        for mirror in [False, True]:
            replay(root / (("probe-" if probe else "recorded-") + ("on" if mirror else "off")), probe, mirror)
