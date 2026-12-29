"""Offline W0 comparison. Run with -B from the pinned GPU environment."""
import io
import json
import os
from pathlib import Path
import struct
import subprocess
import sys
from time import perf_counter
import zipfile

ROOT = Path("C:/workspace/remie/private/hand-tracking/product/A")
REFERENCE = Path(__file__).resolve().parents[3] / "hand-tracking/experiments/player-hand-tracking/tracking"
sys.path.insert(0, str(REFERENCE))
for key in ("TEMP", "TMP", "MPLCONFIGDIR"):
    os.environ[key] = str(ROOT)

import cv2
import numpy as np
import onnxruntime as ort
import directml
import probe
import replay


def fixtures():
    def image(name):
        data = np.frombuffer(probe.asset(name), np.uint8)
        return cv2.cvtColor(cv2.imdecode(data, cv2.IMREAD_COLOR), cv2.COLOR_BGR2RGB)

    yield "black", np.zeros((720, 1280, 3), np.uint8)
    yield "benchmark", cv2.resize(image("woman_hands.jpg"), (1280, 720))
    yield "odd", np.random.default_rng(91).integers(256, size=(481, 639, 3), dtype=np.uint8)
    for name in probe.DIGESTS:
        if name.endswith(".jpg"):
            yield name, image(name)


def profile(path):
    events = json.loads(path.read_text(encoding="utf8"))
    counts = directml.placement(events)
    cpu = sorted({e["args"]["op_name"] for e in events if e.get("cat") == "Node"
                  and e.get("args", {}).get("provider") == "CPUExecutionProvider"
                  and e["name"].endswith("_kernel_time")})
    return dict(kernels=counts, cpu_ops=cpu, file=path.name)


def native(index, model, frames):
    payload = io.BytesIO()
    payload.write(struct.pack("<ii", index + 1, len(model)))
    payload.write(model)
    payload.write(struct.pack("<i", len(frames)))
    for rgb in frames.values():
        payload.write(struct.pack("<ii", rgb.shape[1], rgb.shape[0]))
        payload.write(rgb.tobytes())
    result = subprocess.run([str(ROOT / "probe.exe")], cwd=ROOT, input=payload.getvalue(),
                            capture_output=True, timeout=90)
    log = result.stderr.decode(errors="replace")
    if result.returncode:
        raise RuntimeError(f"Native probe failed ({result.returncode}): {log}")
    placement = profile(ROOT / log.strip().splitlines()[-1])
    data = io.BytesIO(result.stdout)
    decoded = {}
    for name in frames:
        crop = np.frombuffer(data.read(3 * 192 * 256 * 4), "<f4").reshape(1, 3, 256, 192)
        points = np.frombuffer(data.read(133 * 3 * 8), "<f8").reshape(133, 3)
        decoded[name] = crop, points
    samples = np.frombuffer(data.read(), "<f8").reshape(100, 3 + 133 * 3)
    np.testing.assert_array_equal(samples[:, 3:], np.tile(decoded["benchmark"][1].ravel(), (100, 1)))
    return decoded, placement, samples[:, :3]


class ObservedSession:
    """Intercept the real reference call without reimplementing its warp or decoder."""
    def __init__(self, session):
        self.session = session
        self.get_inputs = session.get_inputs

    def run(self, outputs, feed):
        self.crop = next(iter(feed.values()))
        self.start = perf_counter()
        result = self.session.run(outputs, feed)
        self.end = perf_counter()
        return result

    def measure(self, rgb):
        before = perf_counter()
        points = probe.rtmw_result(rgb, self)
        after = perf_counter()
        return points, [1000 * (self.start - before), 1000 * (self.end - self.start),
                        1000 * (after - self.end)]


def compare_points(expected, points):
    if not np.isfinite(points).all():
        raise ValueError("Nonfinite native result")
    actual = probe.sides([dict(x=x, y=y, score=score) if score > 0 else None
                          for x, y, score in points], 5, 91)
    diffs = []
    for side in probe.SIDES:
        for part in ("arm", "hand"):
            for reference, candidate in zip(expected[side][part], actual[side][part], strict=True):
                if (reference is None) != (candidate is None):
                    raise ValueError("Missing point mismatch")
                if reference is not None:
                    diffs.append([abs(reference[key] - candidate[key]) for key in ("x", "y", "score")])
    maxima = np.max(diffs, axis=0) if diffs else np.zeros(3)
    if np.any(maxima > [1e-6, 1e-6, 1e-5]):
        raise ValueError(f"Arm/hand coordinate or score drift: {maxima}")
    return dict(visible=len(diffs), max_abs_xy_score=maxima.tolist())


def stats(samples):
    total = samples.sum(axis=1)
    if not np.isfinite(samples).all() or np.any(samples < 0):
        raise ValueError("Invalid durations")
    return {name: dict(p50=float(np.median(column)), p95=float(np.percentile(column, 95)))
            for name, column in zip(("prepare", "run", "decode", "total"), (*samples.T, total), strict=True)}


def main():
    replay.check_directory(ROOT)
    probe.check_root()
    if ort.__version__ != "1.22.0" or directml.PROVIDER not in ort.get_available_providers():
        raise RuntimeError("Expected ORT DirectML 1.22.0")
    device = "NVIDIA GeForce RTX 4070 SUPER"
    index = directml.adapters().index(device)
    frames = dict(fixtures())
    with zipfile.ZipFile(io.BytesIO(probe.asset("rtmw.zip"))) as archive:
        model = archive.read("end2end.onnx")
    decoded, native_profile, native_ms = native(index, model, frames)
    options = ort.SessionOptions()
    options.log_severity_level = 3
    options.intra_op_num_threads = 4
    options.add_session_config_entry("session.intra_op.allow_spinning", "0")
    options.enable_mem_pattern = False
    options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    options.enable_profiling = True
    options.profile_file_prefix = str(ROOT / "python")
    session = ort.InferenceSession(model, sess_options=options,
                                   providers=[(directml.PROVIDER, {"device_id": index})])
    session.disable_fallback()
    if session.get_providers()[0] != directml.PROVIDER:
        raise RuntimeError("DirectML unavailable")
    probe.rtmw_result(frames["black"], session)
    python_profile = profile(Path(session.end_profiling()))
    observed = ObservedSession(session)
    checks = {}
    for name, rgb in frames.items():
        reference, _ = observed.measure(rgb)
        crop, points = decoded[name]
        np.testing.assert_array_equal(crop, observed.crop, err_msg=name)
        checks[name] = compare_points(reference, points)
    if not any(row["visible"] for name, row in checks.items() if name.endswith(".jpg")):
        raise ValueError("No public image detections")
    for _ in range(10):
        observed.measure(frames["benchmark"])
    python_ms = np.array([observed.measure(frames["benchmark"])[1] for _ in range(100)])
    report = dict(device=device, index=index, checks=checks, native_profile=native_profile,
                  python_profile=python_profile, native_ms=stats(native_ms), python_ms=stats(python_ms))
    (ROOT / "result.json").write_text(json.dumps(report, indent=2), encoding="utf8")
    print("DirectML placement, RGB tensors, arm/hand coordinates and confidence passed")


if __name__ == "__main__":
    main()
