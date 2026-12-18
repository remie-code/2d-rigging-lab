"""Materialize the local Wave 1 project without opening the authoring project."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil

HERE = Path(__file__).resolve().parent
V31 = Path("C:/workspace/remie/codex/astra-3d-modeling/output/experiments/remie-v15-unity-25/v31")
SOURCE = V31 / "Unity"
SPOUT = Path("C:/workspace/remie/code/avator-player/apps/renderer/Library/PackageCache/jp.keijiro.klak.spout@849e7bca3c")
LOCAL = HERE / "local"
PROJECT = LOCAL / "Unity"
KNOT = "Remie17Knot/Remie17Knot.prefab"
GARMENT = "Remie17Knot/GarmentKnot.asset"


def copy(src, dest):
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, dest)


def strip_behaviours(src):
    # This particular prefab is flat Unity YAML. Drop all VRC behaviours and
    # the matching GameObject component references before Unity ever imports it.
    parts = re.split(r"(?m)(?=^--- !u!)", src)
    ids = set(re.findall(r"(?m)^--- !u!114 &(-?\d+)", src))
    if len(ids) != 27 or re.search(r"(?m)^  blueprintId: *\S", src):
        raise ValueError("Unexpected prefab or linked blueprint")
    clean = "".join(part for part in parts if not part.startswith("--- !u!114 "))
    for ident in ids:
        ref = "  - component: {fileID: " + ident + "}\n"
        if clean.count(ref) != 1:
            raise ValueError("Unexpected component reference")
        clean = clean.replace(ref, "")
    return clean


def prepare(reference=True):
    if LOCAL.resolve() != LOCAL or (LOCAL.exists() and any(
        p.resolve() != p for p in LOCAL.rglob("*")
    )):
        raise ValueError("Use a local directory without links")
    assets = SOURCE / "Assets"
    hashes = {}
    files = [KNOT, GARMENT, "RemieFit5/Remie-Fit5.fbx", "Remie31/Idle.json",
             "Remie17/Portrait17.mat", "Remie17/Portrait17.png"]
    for name in ("Crown", "Garment", "Hair", "Stride"):
        files.extend([f"Remie31/Materials/{name}.mat", f"Remie31/Textures/{name}.png"])
    for name in files:
        hashes[name] = hashlib.sha256((assets / name).read_bytes()).hexdigest()
    if (hashes[KNOT] != "a4e0fd148054bd5782305fb68f38b2c8a87f51ecd0a4fc7543f8d7095e5ce946"
            or hashes[GARMENT] != "45de979e6f883d05830ade088903f16ab250b2e5c55590837141f320f80687fb"):
        raise ValueError("Expected v1.7 Knot prefab and garment")
    for name in files:
        target = PROJECT / "Assets" / name
        copy(assets / (name + ".meta"), target.with_name(target.name + ".meta"))
        if name == KNOT:
            clean = strip_behaviours((assets / name).read_text(encoding="utf8"))
            target.write_text(clean, encoding="utf8", newline="\n")
        else:
            copy(assets / name, target)
    for package, version in [(SOURCE / "Packages/jp.lilxyzw.liltoon", "2.3.2"), (SPOUT, "2.0.6")]:
        info = json.loads((package / "package.json").read_text(encoding="utf8"))
        if info["version"] != version:
            raise ValueError(f"Unexpected package {package}")
        shutil.copytree(package, PROJECT / "Packages" / info["name"], dirs_exist_ok=True)
    for name in ["ProjectVersion.txt", "lilToonSetting.json"]:
        copy(SOURCE / "ProjectSettings" / name, PROJECT / "ProjectSettings" / name)
    copy(HERE / "manifest.json", PROJECT / "Packages/manifest.json")
    shutil.copytree(HERE / "Assets", PROJECT / "Assets/Wave1", dirs_exist_ok=True)
    if reference:
        copy(V31 / "knot-review/swing000.png", LOCAL / "evidence/reference.png")
        (LOCAL / "evidence/source.json").write_text(json.dumps(hashes, indent=2), encoding="utf8")
    print(PROJECT)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--skip-reference", action="store_true")
    prepare(not parser.parse_args().skip_reference)
