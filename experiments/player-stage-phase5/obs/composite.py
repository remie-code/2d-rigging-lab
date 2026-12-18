"""Offline-input libobs/D3D11 composition. No Spout plugin, sender or receiver."""
from contextlib import contextmanager
import ctypes as c
from hashlib import sha256
import json
import os
import sys
from uuid import uuid4

import numpy as np

import observe as audit
import render  # Phase 4's targets, placement and readback. Do not call render.host.
from obs_host import OBS, VideoInfo, bind, path_bytes, GS_RGBA, P, U, I, B

RUN = "389a4c86-ab92-4019-90f0-f46a0e25bc9f"
INPUTS = {
    "first": (("before", "image-2.rgba"), ("unity", "image-5.rgba"), ("returned", "image-7.rgba")),
    "restart": (("restarted", "image-2.rgba"),),
}
SCOPE = "libobs-d3d11-from-independent-rgba"
ONE, SRC_ALPHA, INV_SRC_ALPHA = 1, 4, 5
DEFAULT_EFFECT = 0


def load_inputs(args):
    if args != ["--run", RUN]:
        raise ValueError("trial")
    root = audit.direct(audit.ROOT / RUN)
    log = audit.direct(root / "observation.jsonl", False)
    last = json.loads(log.read_bytes().splitlines()[-1])
    if last != {"event": "complete", "summary": {
        "sourceIntact": True, "packageIntact": True, "replay": False,
        "baseline": False, "minimized": False, "obs": False
    }}:
        raise ValueError("unverified-run")
    evidence, images = {}, {}
    sender = None
    for phase, labels in INPUTS.items():
        folder = audit.direct(root / phase / "receiver")
        log_data = audit.direct(folder / "monitor.jsonl", False).read_bytes()
        rows = [json.loads(line) for line in log_data.splitlines()]
        for index, (label, name) in enumerate(labels, 1):
            matches = [row for row in rows if row.get("label") == label]
            if len(matches) != 1:
                raise ValueError("label")
            row = matches[0]
            if (row["type"] != "frame" or row["file"] != name or row["connection"] != index or
                    row["zero"] is not False or row["dxgiFormat"] != 28 or
                    (row["height"], row["width"], 4) != audit.NATIVE):
                raise ValueError("frame")
            suffix = row["name"].removeprefix("RiggingLab-Stage-test-")
            audit.options(["--watch", RUN, phase, suffix])
            if row["name"] != "RiggingLab-Stage-test-" + suffix or sender not in (None, row["name"]):
                raise ValueError("sender")
            sender = row["name"]
            image = audit.original(folder, name.removesuffix(".rgba"))
            images[label] = image
            evidence[label] = {"phase": phase, "file": name, "connection": index,
                               "sourceSha256": audit.digest(image),
                               "monitorSha256": sha256(log_data).hexdigest()}
    hashes = {label: item["sourceSha256"] for label, item in evidence.items()}
    if not (hashes["before"] == hashes["returned"] == hashes["restarted"] != hashes["unity"]):
        raise ValueError("model-change")
    return root, images, evidence


def bind_composition(lib):
    bind(lib)
    render.bind_draw(lib)
    for name, out, args in (
        ("gs_texture_create", P, [U, U, I, U, c.POINTER(P), U]),
        ("gs_texture_destroy", None, [P]),
        ("gs_blend_function_separate", None, [I, I, I, I]),
        ("gs_blend_function", None, [I, I]),
        ("obs_source_draw", None, [P, I, I, U, U, B]),
    ):
        fn = getattr(lib, name)
        fn.argtypes, fn.restype = args, out


@contextmanager
def video(folder):
    # Use libobs core and its D3D11 backend only. No OBS frontend or plugin load.
    if c.sizeof(P) != 8 or c.sizeof(VideoInfo) != 56:
        raise RuntimeError("abi")
    binaries = OBS / "bin/64bit"
    config = folder / "config"
    config.mkdir()
    with os.add_dll_directory(binaries):
        lib = c.CDLL(str(binaries / "obs.dll"))
        bind_composition(lib)
        version = lib.obs_get_version_string().decode()
        if not version.startswith("33.0.3") or not lib.obs_startup(b"en-US", path_bytes(config), None):
            raise RuntimeError("libobs")
        try:
            lib.obs_add_data_path(path_bytes(OBS / "data/libobs") + b"/")
            info = VideoInfo(path_bytes(binaries / "libobs-d3d11.dll"), 60, 1, 640, 360,
                             640, 360, 6, 0, False, 3, 2, 0)
            if lib.obs_reset_video(c.byref(info)):
                raise RuntimeError("video")
            yield lib, version
        finally:
            lib.obs_shutdown()


def draw(lib, texture, mode):
    if mode not in audit.MODES:
        raise ValueError("mode")
    effect = lib.obs_get_base_effect(DEFAULT_EFFECT)
    if not effect:
        raise RuntimeError("effect")
    lib.gs_blend_state_push()
    try:
        lib.gs_enable_blending(True)
        # OBS 33.0.3 gs_reset_blend_state: straight RGB, accumulated alpha.
        lib.gs_blend_function_separate(SRC_ALPHA, INV_SRC_ALPHA, ONE, INV_SRC_ALPHA)
        if mode == 4:
            lib.gs_blend_function(ONE, INV_SRC_ALPHA)
        passes = 0
        while lib.gs_effect_loop(effect, b"Draw"):
            lib.obs_source_draw(texture, 0, 0, 0, 0, False)
            passes += 1
        if passes != 1:
            raise RuntimeError("draw")
    finally:
        lib.gs_blend_state_pop()


def capture(lib, image):
    if image.shape != audit.NATIVE or image.dtype != np.uint8 or not image.flags.c_contiguous:
        raise ValueError("input-format")
    h, w, _ = audit.NATIVE
    with render.graphics(lib):
        # gs_texture_create takes an array of byte pointers, one per mip level.
        pixels = (P * 1)(image.ctypes.data)
        texture = lib.gs_texture_create(w, h, GS_RGBA, 1, pixels, 0)
        if not texture:
            raise RuntimeError("upload")
        try:
            frames = {}
            for mode in audit.MODES:
                def paint(mode=mode):
                    draw(lib, texture, mode)

                out = frames[mode] = {}
                with render.render(lib, audit.NATIVE, (0, 0, 0, 0), paint) as frozen:
                    with render.render(lib, audit.CANVAS, (0, 0, 0, 0),
                                       lambda: render.place(lib, frozen, audit.SCALE)) as placed:
                        out["native"] = render.readback(lib, frozen, audit.NATIVE)
                        out["placed"] = render.readback(lib, placed, audit.CANVAS)
                for key, bg in (("black", 0), ("white", 1)):
                    with render.render(lib, audit.NATIVE, (bg, bg, bg, 1), paint) as target:
                        out[key] = render.readback(lib, target, audit.NATIVE)
            return frames
        finally:
            lib.gs_texture_destroy(texture)


def run(args, publish):
    root, images, evidence = load_inputs(args)
    folder = root / ("libobs-composite-" + str(uuid4()))
    folder.mkdir()
    audit.direct(folder)
    (folder / "png").mkdir()
    os.environ["TEMP"] = os.environ["TMP"] = str(folder)
    os.chdir(folder)
    scope = {"scope": SCOPE, "pluginReceived": False}
    publish({**scope, "folder": folder.name})
    stage = "startup"
    try:
        with video(folder) as (lib, version):
            audit.record(folder, "session", {**scope, "run": RUN, "inputs": evidence,
                         "libobs": version, "scale": audit.SCALE, "left": audit.LEFT, "top": audit.TOP,
                         "native": audit.NATIVE, "canvas": audit.CANVAS, "modes": audit.MODES})
            for label, raw in images.items():
                stage = label
                audit.save(folder, label, raw, capture(lib, raw), None)
                publish({"composited": label})
            stage = "shutdown"
        complete = {**scope, "labels": list(images)}
        audit.record(folder, "complete", complete)
        publish({"complete": list(images)})
    except Exception as error:
        audit.record(folder, "incomplete", {**scope, "stage": stage, "error": type(error).__name__})
        raise


if __name__ == "__main__":
    public = os.fdopen(os.dup(sys.stdout.fileno()), "w", encoding="ascii")
    with open(os.devnull, "w") as sink:
        os.dup2(sink.fileno(), 1)
        os.dup2(sink.fileno(), 2)
    sys.stdout = sys.stderr = open(os.devnull, "w")

    try:
        run(sys.argv[1:], lambda data: print(json.dumps(data), file=public, flush=True))
    except Exception:
        sys.exit(1)
