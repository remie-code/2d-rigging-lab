"""Verify the bundle, load log and GPU captures from test.ps1."""
import hashlib
import json
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
LOCAL = HERE / "local"
OUT = LOCAL / "evidence"


def require(ok, message):
    if not ok:
        raise ValueError(message)


def read(path):
    with Image.open(path) as image:
        require(image.size == (1280, 1280) and image.mode == "RGBA", str(path))
        return np.array(image, dtype=np.int16)


def compare(a, b):
    delta = np.abs(a - b)
    return dict(changed=int(np.any(delta, axis=2).sum()),
                strong=int((delta.max(axis=2) >= 16).sum()),
                mean=delta.mean(axis=(0, 1)).tolist(), peak=int(delta.max()))


def main():
    model = LOCAL / "model"
    info = json.loads((model / "model.stage3d.json").read_text(encoding="utf8"))
    sha = hashlib.sha256((model / "avatar.bundle").read_bytes()).hexdigest()
    require({p.name for p in model.iterdir()} == {"avatar.bundle", "model.stage3d.json"}, "Unexpected file")
    require(info["sha256"] == sha and info["asset"] == "avatar" and info["bundle"] == "avatar.bundle",
            "Unexpected metadata")
    log = (LOCAL / "probe.log").read_text(encoding="utf8")
    require("[Proof] PASS" in log and f'[Proof] LOADED {info["modelId"]} {sha}' in log, "No successful load")
    for name in ("Crown", "Portrait", "Garment", "Stride", "Hair"):
        require(any(f"[Proof] SKIN R30_{name} " in line and "lilToon supported=True" in line
                    for line in log.splitlines()), name)
    rest = read(OUT / "rest.png")
    alpha = rest[:, :, 3]
    reference = HERE.parents[1] / "player-3d-runtime/local/evidence/sender.png"
    report = dict(sha256=sha, transparent=int((alpha == 0).sum()), opaque=int((alpha == 255).sum()),
                  intermediate=int(((alpha > 0) & (alpha < 255)).sum()),
                  **{key: compare(rest, read(OUT / f"{key}.png")) for key in ("head", "face", "restored")})
    if reference.exists():
        report["phase1"] = compare(rest, read(reference))
    text = json.dumps(report, indent=2)
    print(text)
    (OUT / "report.json").write_text(text, encoding="utf8")
    require(report["transparent"] > 0 and report["opaque"] > 0 and report["intermediate"] > 0,
            "Missing alpha levels")
    require(report["head"]["strong"] > 1000 and report["face"]["strong"] > 100, "No visible motion")
    require(report["restored"]["strong"] < 100, "Pose did not return to rest")
    if "phase1" in report:
        require(max(report["phase1"]["mean"]) < 1, "Unexpected Phase 1 image difference")


if __name__ == "__main__":
    main()
