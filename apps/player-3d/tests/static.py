"""Run the real Win64 player against the W1 exporter and W0 captures, without a visible window."""
import argparse
import copy
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile

import numpy as np
from PIL import Image

APP = Path(__file__).resolve().parents[1]
SOURCE = APP.parents[1] / "experiments/player-stage-phase3"
MODEL = SOURCE / "export/local/model/model.stage3d.json"


def check(condition, reason):
    if not condition:
        raise AssertionError(reason)


def run(folder, name, *args, manifest=MODEL, error=None):
    png, log = folder / f"{name}.png", folder / f"{name}.log"
    cmd = [PLAYER, "-batchmode", "-force-d3d11", "-logFile", log, "-stageModel", manifest,
           "-stageSnapshot", png, *args]
    result = subprocess.run(cmd, timeout=45, creationflags=subprocess.CREATE_NO_WINDOW)
    text = log.read_text(encoding="utf8")
    if error is not None:
        check(result.returncode == 1 and "[Stage3D] FAILED" in text and error in text and
              "[Stage3D] READY" not in text and not png.exists(), f"expected {error} in {log}")
        print(f"{name}: rejected ({error})", flush=True)
        return
    check(result.returncode == 0 and "[Stage3D] READY" in text and
          not any(s in text for s in ("Exception", "[Stage3D] FAILED", "Shader error")), log)
    with Image.open(png) as image:
        check(image.mode == "RGBA", png)
        model = json.loads(manifest.read_text(encoding="utf8"))
        check(f"[Stage3D] READY {model['modelId']} {model['sha256']} {image.width}x{image.height}" in text, log)
        check(text.count("shader=lilToon ") == 5, log)
        print(f"{name}: {image.size}", flush=True)
        return np.asarray(image, dtype=np.int16)


def compare(a, b):
    check(a.shape == b.shape, (a.shape, b.shape))
    changes = np.abs(a - b)
    return {"mean": changes.mean(axis=(0, 1)).tolist(), "peak": int(changes.max()),
            "changed": int((changes.max(axis=2) != 0).sum()),
            "alphaChanged": int((changes[:, :, 3] != 0).sum())}


def captures(folder, model):
    reference = run(folder, "reference", "-stageReference",
                    "-stageModelId", model["modelId"], "-stageSha256", model["sha256"])
    with Image.open(SOURCE / "unity/local/evidence/rest.png") as image:
        baseline = np.asarray(image, dtype=np.int16)
    report = {}
    for part, (x, y, w, h) in {
        "all": (0, 0, 1280, 1280), "glasses": (534, 380, 210, 85),
        "face": (542, 347, 196, 169), "hair": (315, 380, 220, 400),
        "garment": (500, 780, 280, 470)
    }.items():
        delta = compare(reference[y:y+h, x:x+w], baseline[y:y+h, x:x+w])
        report[part] = delta
        check(max(delta["mean"]) < 1, (part, delta))
    alpha = reference[:, :, 3]
    partial = (alpha > 0) & (alpha < 255)
    report["alpha"] = {"clear": int((alpha == 0).sum()), "partial": int(partial.sum()),
                       "opaque": int((alpha == 255).sum())}
    check(min(report["alpha"].values()) > 0, report)
    check(not reference[alpha == 0].any() and (reference[partial, :3] > alpha[partial, None]).any(),
          "expected transparent black and unassociated edge RGB")

    normal = run(folder, "normal")
    wide = run(folder, "wide", "-stageFrame", "1620,1620,1920")
    small = run(folder, "small", "-stageFrame", "1620,1080,1280")
    pan = run(folder, "pan", "-stageFrame", "1620,1620,1920", "-stageView", "1,230,90")
    zoom = run(folder, "zoom", "-stageView", "1.25,0,0")
    check(normal.shape == (1920, 1080, 4) and wide.shape == (1920, 1620, 4)
          and small.shape == (1280, 1080, 4), "unexpected output size")
    report["wideCrop"] = compare(normal, wide[:, 270:-270])
    report["pan"] = compare(pan[90:, 230:], wide[:-90, :-230])
    down = np.asarray(Image.fromarray(wide[:, :, 3].astype("uint8")).resize((1080, 1280)), dtype=np.int16)
    report["resizedAlphaMean"] = float(np.abs(small[:, :, 3] - down).mean())
    check(max(report["wideCrop"]["mean"] + report["pan"]["mean"]) < 1, report)
    check(report["resizedAlphaMean"] < 1, report)
    for frame in (normal, wide, small, pan, zoom):
        check((frame[:, :, 3] == 255).sum() > 50000, "empty perspective render")
    top = lambda img: int(np.nonzero(img[:, :, 3])[0].min())
    check(abs(top(zoom) - (960 + (top(normal) - 960) * 1.25)) < 2, "zoom moved the camera")
    report["top"] = [top(normal), top(zoom)]
    (folder / "report.json").write_text(json.dumps(report, indent=2), encoding="utf8")
    print(json.dumps(report), flush=True)


def failures(folder, model):
    run(folder, "wrong-id", "-stageModelId", "different", error="Requested modelId mismatch")
    run(folder, "wrong-revision", "-stageSha256", "0" * 64, error="Requested sha256 mismatch")
    run(folder, "bad-frame", "-stageFrame", "1620,1080,1281", error="Invalid frame dimensions")
    run(folder, "bad-view", "-stageView", "NaN,0,0", error="Invalid view")
    with tempfile.TemporaryDirectory(dir=folder) as work:
        manifest = Path(work) / MODEL.name
        bundle = Path(work) / model["bundle"]

        def reject(name, reason, data):
            manifest.write_bytes(data if isinstance(data, bytes) else json.dumps(data).encode())
            run(folder, name, manifest=manifest, error=reason)

        reject("missing", "Missing avatar.bundle", model)
        reject("version", "Expected unityVersion", dict(model, unityVersion="2021.1.0f1"))
        reject("platform", "Expected target", dict(model, target="Android"))
        reject("redirect", "Expected bundle", dict(model, bundle="../avatar.bundle"))
        reject("utf8-bom", "Unexpected UTF-8 BOM", b"\xef\xbb\xbf" + MODEL.read_bytes())
        reject("duplicate", "already exists", b'{"target":"x",' + MODEL.read_bytes()[1:])
        reject("case", "Unexpected manifest fields", dict(model, Target="Android"))
        bad = copy.deepcopy(model)
        del bad["camera"]["heightM"]
        reject("height", "camera.heightM", bad)
        bad["camera"]["heightM"] = "1.3"
        reject("type", "Expected Single at camera.heightM", bad)
        broken = b"invalid data for the bundle"
        bundle.write_bytes(broken)
        reject("damaged", "Bundle hash mismatch", model)
        reject("not-bundle", "Invalid or incompatible avatar.bundle",
               dict(model, sha256=hashlib.sha256(broken).hexdigest()))
        bundle.write_bytes((MODEL.parent / model["bundle"]).read_bytes())
        bad = copy.deepcopy(model)
        bad["bones"][0]["path"] = "MissingJoint"
        reject("missing-bone", "Missing path for", bad)
        bad = copy.deepcopy(model)
        bad["shapes"][0]["name"] = "MissingShape"
        reject("missing-shape", "MissingShape", bad)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--isolated", action="store_true")
    build = "build-isolated" if parser.parse_args().isolated else "build"
    PLAYER = APP / "local" / build / "Stage3D.exe"
    out = Path(tempfile.mkdtemp(prefix="static-", dir=APP / "local"))
    print(out, flush=True)
    info = json.loads(MODEL.read_text(encoding="utf8"))
    captures(out, info)
    failures(out, info)
    print("PASS", flush=True)
