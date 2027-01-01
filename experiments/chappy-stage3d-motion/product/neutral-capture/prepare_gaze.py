"""Regenerate only the three archived gaze tracks used by the cinema shots."""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys

source = Path(__file__).resolve().parents[2]
dest = Path(sys.argv[1]).resolve() / "gaze"
expected = json.loads((source / "expected.json").read_text())
for i in range(3):
    folder = dest / str(i)
    folder.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source / "gaze" / str(i) / "scores.json", folder / "scores.json")
subprocess.run([sys.executable, "-X", "utf8", source / "gaze/run.py"], cwd=dest, check=True)
for path in ("clips.js", "0/data.txt", "1/data.txt", "2/data.txt"):
    data = (dest / path).read_text(encoding="utf-8-sig").encode("utf8")
    if hashlib.sha256(data).hexdigest() != expected["gaze/" + path]:
        raise ValueError("Archived gaze track changed: " + path)
