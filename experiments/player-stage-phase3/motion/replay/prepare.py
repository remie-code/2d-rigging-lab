"""Prepare an isolated replay with the reviewed control files and no previous outputs."""
import argparse
from pathlib import Path
import re
import sys

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE.parent))
import baseline


def location(name):
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]*", name):
        raise ValueError("Use a fresh run name containing letters, digits, '-' or '_'")
    root = HERE / "local" / name
    if root.resolve() != root:
        raise ValueError("Linked output directory")
    return root


def prepare(name):
    root = location(name)
    baseline.check(None)
    root.mkdir(parents=True, exist_ok=False)
    for folder, controls in (("dynamics-pendulum", baseline.CONTROLS), ("pendulum-hold", baseline.CONTROLS[:3])):
        target = root / folder
        target.mkdir()
        for view in ("frames", "rear"):
            (target / view).mkdir()
        for filename in controls:
            with (target / filename).open("xb") as dest:
                dest.write((baseline.RUNTIME / "local" / folder / filename).read_bytes())
    baseline.controls(root / "dynamics-pendulum", root / "pendulum-hold")
    (root / "prepared").touch(exist_ok=False)
    print(root)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("name")
    prepare(parser.parse_args().name)
