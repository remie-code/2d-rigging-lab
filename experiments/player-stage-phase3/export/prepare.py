"""Populate the isolated Unity project with the Wave 0 subset and embedded UPM packages."""
import argparse
import json
from pathlib import Path
import shutil

HERE = Path(__file__).resolve().parent
LOCAL = HERE / "local"
PROJECT = LOCAL / "Export"
PHASE1 = HERE.parents[1] / "player-3d-runtime"
SOURCE = PHASE1 / "local/Unity"
PACKAGES = HERE.parents[2] / "packages"


def copy(source, dest):
    dest.parent.mkdir(parents=True, exist_ok=True)
    if source.is_dir():
        shutil.copytree(source, dest, dirs_exist_ok=True)
    else:
        shutil.copyfile(source, dest)


def sync_code(source, dest):
    # Remove stale generated copies (especially test entry points) between batch runs.
    if dest.exists():
        for path in dest.rglob("*"):
            if path.suffix in (".cs", ".asmdef") and (
                source is None or not (source / path.relative_to(dest)).is_file()
            ):
                path.unlink()
                Path(str(path) + ".meta").unlink(missing_ok=True)
    if source is not None:
        copy(source, dest)


def prepare(tests):
    if LOCAL.resolve() != LOCAL or any(p.resolve() != p for p in LOCAL.rglob("*")):
        raise ValueError("Do not use links inside local/")
    if (PROJECT / "Temp/UnityLockfile").exists():
        raise ValueError("Close the isolated Unity editor before preparing")
    manifest = json.loads((PHASE1 / "manifest.json").read_text(encoding="utf8"))
    manifest.setdefault("dependencies", {})["com.unity.nuget.newtonsoft-json"] = "3.2.1"
    (PROJECT / "Packages").mkdir(parents=True, exist_ok=True)
    (PROJECT / "Packages/manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf8")
    package = Path("Packages/jp.lilxyzw.liltoon")
    if json.loads((SOURCE / package / "package.json").read_text(encoding="utf8"))["version"] != "2.3.2":
        raise ValueError("Expected lilToon 2.3.2")
    for path in [package, "ProjectSettings/lilToonSetting.json", "ProjectSettings/ProjectVersion.txt"]:
        copy(SOURCE / path, PROJECT / path)
    for folder in ["Remie17", "Remie17Knot", "Remie31", "RemieFit5"]:
        # An old local copy must never mask a missing source asset or its GUID.
        for existing in (PROJECT / "Assets" / folder).rglob("*"):
            if existing.is_file() and not (SOURCE / existing.relative_to(PROJECT)).is_file():
                raise ValueError(f"Stale asset in isolated project: {existing}")
        for suffix in ("", ".meta"):
            path = Path("Assets") / (folder + suffix)
            copy(SOURCE / path, PROJECT / path)
    for name, code in [("stage3d-format", "Runtime"), ("stage3d-exporter", "Editor")]:
        dest = PROJECT / "Packages" / ("com.rigginglab." + name)
        for path in ["package.json", "package.json.meta", code + ".meta"]:
            copy(PACKAGES / name / path, dest / path)
        sync_code(PACKAGES / name / code, dest / code)
    copy(HERE / "RemieExport.cs", PROJECT / "Assets/Editor/RemieExport.cs")
    copy(HERE.parent / "motion/profile/motion.json", PROJECT / "Assets/Editor/motion.json")
    sync_code(HERE / "Tests/Editor" if tests else None, PROJECT / "Assets/Editor/Tests")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--tests", action="store_true")
    prepare(parser.parse_args().tests)
