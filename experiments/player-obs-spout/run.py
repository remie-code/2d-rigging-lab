"""Replay local raw RGBAs through probe.exe and one persistent private source per mode."""
from contextlib import contextmanager, ExitStack
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import tempfile
from time import perf_counter, sleep
from uuid import uuid4

import numpy as np
from PIL import Image

from obs_host import capture, host, receiver, settings


ROOT = Path(__file__).resolve().parent
SENDER = ROOT.parent / "player-2d-spout/native/out/probe.exe"
MODEL_2D = ROOT.parent / "player-2d-spout/out/probe-L3CO9B/stage.rgba"
MODEL_3D = ROOT.parent / "player-3d-runtime/local/live-test/1797562522679590000"


def load(path, w, h):
    data = np.fromfile(path, dtype=np.uint8).reshape(h, w, 4)
    if not np.any(data[:, :, 3] == 255) or not np.any(data[:, :, 3] == 0):
        raise ValueError("Missing opaque or transparent pixels")
    return data


def convert(data, to_straight):
    result = data.copy()
    alpha = data[:, :, 3:4].astype(np.uint16)
    rgb = data[:, :, :3].astype(np.uint16)
    if to_straight:
        if np.any(rgb > alpha):
            raise ValueError("Invalid premultiplied color")
        result[:, :, :3] = (rgb * 255 + alpha // 2) // np.maximum(1, alpha)
    else:
        result[:, :, :3] = (rgb * alpha + 127) // 255
    return result


def reference(original, premultiplied, bg, linear):
    alpha = original[:, :, 3:4].astype(np.float32) / 255
    rgb = original[:, :, :3].astype(np.float32) / 255
    if linear:
        if premultiplied:
            rgb /= np.maximum(alpha, 1 / 255)
        decoded = np.where(rgb <= .04045, rgb / 12.92, ((rgb + .055) / 1.055) ** 2.4)
        mix = decoded * alpha + bg * (1 - alpha)
        out = np.where(mix <= .0031308, mix * 12.92, 1.055 * mix ** (1 / 2.4) - .055)
    else:
        out = (rgb if premultiplied else rgb * alpha) + bg * (1 - alpha)
    return np.rint(out * 255).clip(0, 255).astype(np.uint8)


def compare(original, expected, received):
    if received is None or received.shape != original.shape:
        raise ValueError("Missing frame or wrong dimensions")
    delta = np.abs(expected.astype(np.int16) - received[:, :, :3]).max(axis=2)
    alpha = original[:, :, 3]
    edge = (alpha > 0) & (alpha < 255)
    return {"partial": int(edge.sum()), "maxRGB": int(delta.max()),
            "partialMeanMaxRGB": round(float(delta[edge].mean()), 3),
            "over1": int((delta > 1).sum()), "over2": int((delta > 2).sum()),
            "opaqueOver2": int((delta[alpha == 255] > 2).sum()),
            "transparentOver2": int((delta[alpha == 0] > 2).sum()),
            "alphaNot255": int((received[:, :, 3] != 255).sum())}


def cases():
    first = load(MODEL_3D / "receiver/received.rgba", 720, 840)
    second = load(MODEL_3D / "reconnected/received.rgba", 720, 840)
    two = load(MODEL_2D, 1080, 1920)
    return [("3d", first, first), ("3d-restart", second, second),
            ("2d", two, two), ("2d-straight", two, convert(two, True)),
            ("3d-premultiplied", first, convert(first, False)), ("3d-return", second, second)]


@contextmanager
def sender(name, frame):
    h, w = frame.shape[:2]
    with subprocess.Popen([SENDER, "send", name, str(w), str(h)], stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, creationflags=subprocess.CREATE_NO_WINDOW) as proc:
        try:
            proc.stdin.write(frame.tobytes())
            proc.stdin.flush()
            hello = json.loads(proc.stdout.readline())
            if (hello["name"], hello["width"], hello["height"], hello["dxgiFormat"]) != (name, w, h, 28):
                raise RuntimeError("Wrong sender")
            yield proc
        finally:
            proc.stdin.close()
            try:
                if proc.wait(timeout=5):
                    raise RuntimeError("probe.exe failed")
            except subprocess.TimeoutExpired:
                proc.kill()
                raise


def marker_state(image, colors):
    pixels = image[[4, -5], [4, -5], :3].astype(int)
    matches = np.max(np.abs(pixels - colors), axis=1) <= 1
    return bool(matches.all()), bool(matches[0] != matches[1])


def wait_for_frame(lib, sources, proc, frame, colors):
    begin = perf_counter()
    payload = frame.tobytes()
    seen, mismatched = {}, dict.fromkeys(sources, 0)
    while len(seen) < len(sources) and perf_counter() - begin < 8:
        proc.stdin.write(payload)
        proc.stdin.flush()
        sleep(.025)
        for mode, source in sources.items():
            if mode in seen:
                continue
            image = capture(lib, source, 0)
            if image is None or image.shape != frame.shape:
                continue
            matches, split = marker_state(image, colors)
            mismatched[mode] += int(split)
            if matches and image[:, :, :3].any():
                seen[mode] = round((perf_counter() - begin) * 1000, 1)
    if len(seen) != len(sources):
        raise RuntimeError(f"Frame timeout. Expected {colors}, detected at {seen} ms, split={mismatched}")
    return {"ms": seen, "splitSamples": mismatched}


def run():
    root = ROOT / "out"
    root.mkdir(exist_ok=True)
    folder = Path(tempfile.mkdtemp(prefix="obs-", dir=root))
    print(folder, flush=True)
    name = "RiggingLab-Obs-" + uuid4().hex
    inputs = cases()
    with host(folder) as (lib, initialized), ExitStack() as stack:
        config = settings(lib, name)
        print(config, flush=True)
        modes = config["compositemode"]["choices"]
        poll = config["tickspeedlimit"]["default"]
        report = {"libobs": lib.obs_get_version_string().decode(), "spoutsenders": name,
                  "moduleInitialized": initialized,
                  "settings": config, "tickspeedlimit": poll, "runs": []}
        sources = {mode: stack.enter_context(receiver(lib, name, mode, poll))
                   for label, mode in modes.items() if label != "Opaque"}
        if len(sources) != 3:
            raise RuntimeError("Expected three alpha modes")
        for i, (label, original, frame) in enumerate(inputs):
            mark = frame.copy()
            colors = np.array([[31 + i * 30, 97, 213 - i * 25], [200 - i * 20, 201, 17 + i * 15]])
            mark[:8, :8, :3], mark[:8, :8, 3] = colors[0], 255
            mark[-8:, -8:, :3], mark[-8:, -8:, 3] = colors[1], 255
            if np.any(frame[:8, :8]) or np.any(frame[-8:, -8:]):
                raise RuntimeError("Need transparent black corners")
            with sender(name, mark) as proc:
                row = {"case": label, "size": list(frame.shape[:2][::-1]),
                       "sha256": sha256(frame).hexdigest(), "pid": proc.pid,
                       "markers": colors.tolist(), "observed": wait_for_frame(lib, sources, proc, mark, colors)}
                print(label, row["observed"], flush=True)
                row["removed"] = wait_for_frame(lib, sources, proc, frame, np.zeros((2, 3)))
                for linear in (False, True):
                    for bg, background in enumerate(("black", "white")):
                        key = ("linear-" if linear else "encoded-") + background
                        expected = reference(original, label.startswith("2d"), bg, linear)
                        row[key] = {}
                        for mode, source in sources.items():
                            actual = capture(lib, source, bg, linear)
                            row[key][mode] = compare(original, expected, actual)
                            Image.fromarray(actual[:, :, :3]).save(folder / f"{label}-{key}-{mode}.png")
            # Poll the same private sources throughout the gap. A zero-size
            # source, a cleared frame and a retained old image are distinct.
            gap = perf_counter()
            row["gap"] = {}
            while perf_counter() - gap < 1.5:
                for mode, source in sources.items():
                    image = capture(lib, source, 0)
                    state = "no-size" if image is None else ("visible" if image[:, :, :3].any() else "black")
                    history = row["gap"].setdefault(mode, [])
                    if not history or history[-1][0] != state:
                        history.append([state, round((perf_counter() - gap) * 1000, 1)])
                sleep(.05)
            report["runs"].append(row)
            (folder / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")


if __name__ == "__main__":
    run()
