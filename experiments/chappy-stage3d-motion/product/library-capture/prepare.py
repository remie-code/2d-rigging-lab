"""Stage the archived 40 Hz takes, including their original vowel inputs."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil

from PIL import Image


ROOT = Path(__file__).resolve().parents[2]
TAKES = json.loads((ROOT / "catalog/takes.json").read_text(encoding="utf8"))
REPLACEMENTS = {10: 320, 11: 320, 19: 400, 34: 320, 45: 320}
SIZES = {"p": (832, 880), "s": (832, 880), "f": (576, 1008)}


def stage(row, archive, work):
    number = row["id"]
    if number in REPLACEMENTS:
        return
    path = Path(row["input"])
    expected = (work / path).read_text(encoding="utf-8-sig")
    if expected != (archive / path).read_text(encoding="utf-8-sig"):
        raise ValueError(f"Original inputs do not match for {number}")
    source = archive / path.parent
    dest = work / "frames" / f"{number:02}" / "legacy"
    dest.mkdir(parents=True, exist_ok=True)
    if (dest / "done").exists():
        raise FileExistsError(f"Use a fresh staging folder for {number}")
    lips = [line.split()[-5:] for line in expected.splitlines()]
    if len(lips) != row["frames"]:
        raise ValueError(f"Wrong duration for {number}")
    fingerprint = hashlib.sha256()
    for i in range(row["frames"]):
        for angle, size in SIZES.items():
            name = f"{i:03}{angle}.jpg"
            with Image.open(source / name) as pic:
                if pic.size != size or pic.format != "JPEG":
                    raise ValueError(f"Wrong image size for {source / name}")
            data = (source / name).read_bytes()
            fingerprint.update(data)
            (dest / name).write_bytes(data)
    (dest / "vowels.csv").write_text("".join(",".join(line) + "\n" for line in lips), encoding="utf8")
    (dest / "archive.sha256").write_text(fingerprint.hexdigest(), encoding="ascii")
    (dest / "done").write_text(str(len(lips)), encoding="ascii")
    print(f"{number:02} {len(lips)} frames x 3", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("work", type=Path)
    parser.add_argument("archive", type=Path, help="W0 capture directory containing suite and take47..50")
    args = parser.parse_args()
    shutil.copyfile(ROOT / "catalog/takes.json", args.work / "takes.json")
    for take in TAKES:
        stage(take, args.archive, args.work)
