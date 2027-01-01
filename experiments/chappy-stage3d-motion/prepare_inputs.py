"""Stage a fresh offline capture folder, or check the archived inputs in temporary storage."""

import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

import numpy as np

ROOT = Path(__file__).resolve().parent
NEUTRAL = ROOT.parents[1] / "apps/runtime-player/assets/neutral-motions"
SOURCES = (
    "*.cs", "prepare.ps1", "suite/*.py", "suite/template.html", "suite/timing.json",
    "suite/queue.txt", "links/*.py", "links/index.html", "neutral/*.py", "neutral/paper.cjs",
    "neutral/index.html", "stay/*.py", "stay/index.html", "gaze/**/*.py", "gaze/**/index.html",
    "gaze/*/scores.json",
)
ENTRY_POINTS = {
    "Turn": "Film", "Five": "Five", "Laugh": "Laugh", "Bridge": "Bridge", "Links": "Links",
    "LibraryFilm": "LibraryFilm", "Deflated": "Deflated", "WryTrio": "WryTrio",
    "Read": "NeutralRead", "Stay": "StayFilm", "GazeFilm": "GazeFilm", "LevelFilm": "LevelFilm",
    "ScreenFilm": "ScreenFilm", "AudienceFilm": "AudienceFilm",
}


def digest(path):
    # Git and NumPy use different line endings on Windows.
    return hashlib.sha256(path.read_text(encoding="utf-8-sig").encode("utf8")).hexdigest()


def check_table(path, shape):
    values = np.loadtxt(path)
    if values.shape != shape or not np.isfinite(values).all():
        raise ValueError(f"{path} must have {shape} finite values")


def stage(out):
    for pattern in SOURCES:
        for src in ROOT.glob(pattern):
            target = out / src.relative_to(ROOT)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, target)

    for source, method in ENTRY_POINTS.items():
        code = (out / f"{source}.cs").read_text(encoding="utf8")
        if f"public static void {method}()" not in code:
            raise ValueError(f"Missing Act34.{method} in {source}.cs")
    for path in ("Stage.cs", "core.cs", "prepare.ps1", "links/mux.py", "suite/render.py",
                 "neutral/paper.cjs", "gaze/levels/cinema/others/index.html"):
        if not (out / path).is_file():
            raise FileNotFoundError(path)
    for path in ("links", "neutral", "stay", "gaze", "gaze/levels", "gaze/levels/cinema"):
        for name in ("index.html", "mux.py"):
            if not (out / path / name).is_file():
                raise FileNotFoundError(f"{path}/{name}")

    def run(script, *args, cwd=out):
        subprocess.run([sys.executable, "-B", "-X", "utf8", script, *args], cwd=cwd, check=True)

    for name in ("questions", "search", "joy", "react", "lips", "page"):
        run(f"suite/{name}.py")
    run("neutral/paper.py", NEUTRAL)
    run("run.py", cwd=out / "gaze")

    queue = (out / "suite/queue.txt").read_text().splitlines()
    if queue != [f"{i:02}" for i in range(1, 53) if i not in range(47, 51)]:
        raise ValueError("Bad LibraryFilm queue")
    rows = json.loads((out / "suite/timing.json").read_text(encoding="utf8"))
    if [row["id"] for row in rows] != list(range(1, 53)):
        raise ValueError("Expected takes 01–52")

    checked = {"suite/index.html", "neutral/paper.jobs.json", "gaze/clips.js"}
    for row in rows:
        i, frames = row["id"], len(row["mouth"])
        if frames * 25 != row["duration"]:
            raise ValueError(f"Duration mismatch on take {i}")
        if i in range(47, 51):
            path = f"take{i}/lips.txt"
            if digest(ROOT / path) != digest(out / path):
                raise ValueError(f"Vowels differ from the archived {path}")
            check_table(out / path, (frames, 5))
        else:
            path = f"suite/{i:02}/score.txt"
            check_table(out / path, (frames, 34))
            if not (out / path).with_name("ready").exists():
                raise ValueError(f"No ready flag for {path}")
        checked.add(path)

    clips = json.loads((out / "gaze/clips.js").read_text().removeprefix("const clips="))
    if [len(clip["events"]) for clip in clips] != [11, 19, 9]:
        raise ValueError("Unexpected gaze events")
    for i in range(3):
        path = f"gaze/{i}/data.txt"
        check_table(out / path, (750, 4))
        checked.add(path)

    expected = json.loads((ROOT / "expected.json").read_text())
    if checked != expected.keys():
        raise ValueError("Missing or unexpected reference hashes")
    changed = [path for path in expected if digest(out / path) != expected[path]]
    if changed:
        raise ValueError(f"Different from the original captures: {changed}")
    (out / "gaze/ready").touch()
    print(f"Verified {len(checked)} files: 48 scores, 4 wry takes, 39 gaze events, 3 gaze tracks, 2D neutral and suite page.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, help="A new folder for prepare.ps1 and the generated inputs")
    args = parser.parse_args()
    if args.output:
        args.output.mkdir(parents=True)
        stage(args.output.resolve())
    else:
        with tempfile.TemporaryDirectory() as work:
            stage(Path(work))
