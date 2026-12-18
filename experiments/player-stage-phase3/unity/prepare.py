"""Stage only the required files in two isolated Unity projects."""
import json
from pathlib import Path
import shutil
import sys

HERE = Path(__file__).resolve().parent
LOCAL = HERE / "local"
PHASE1 = HERE.parents[1] / "player-3d-runtime"
SOURCE = PHASE1 / "local/Unity"


def copy(source, dest):
    dest.parent.mkdir(parents=True, exist_ok=True)
    if source.is_dir():
        shutil.copytree(source, dest, dirs_exist_ok=True)
    else:
        shutil.copyfile(source, dest)


def prepare(role):
    if role not in ("Export", "Player"):
        raise ValueError(role)
    if LOCAL.resolve() != LOCAL or any(p.resolve() != p for p in LOCAL.rglob("*")):
        raise ValueError("Use a local directory without links")
    project = LOCAL / role
    copy(PHASE1 / "manifest.json", project / "Packages/manifest.json")
    copy(SOURCE / "ProjectSettings/ProjectVersion.txt", project / "ProjectSettings/ProjectVersion.txt")
    copy(HERE / "StageModel.cs", project / "Assets/StageModel.cs")
    copy(HERE / "BuildSettings.cs", project / "Assets/Editor/BuildSettings.cs")
    copy(HERE / role, project / "Assets")
    if role == "Player":
        copy(PHASE1 / "Assets/Resolve.shader", project / "Assets/Resources/Resolve.shader")
        return
    package = Path("Packages/jp.lilxyzw.liltoon")
    if json.loads((SOURCE / package / "package.json").read_text(encoding="utf8"))["version"] != "2.3.2":
        raise ValueError("Expected lilToon 2.3.2")
    for path in [package, "ProjectSettings/lilToonSetting.json"]:
        copy(SOURCE / path, project / path)
    for folder in ["Remie17", "Remie17Knot", "Remie31", "RemieFit5"]:
        for suffix in ("", ".meta"):
            path = Path("Assets") / (folder + suffix)
            copy(SOURCE / path, project / path)


if __name__ == "__main__":
    prepare(sys.argv[1])
