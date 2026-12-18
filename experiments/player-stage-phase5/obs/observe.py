"""Phase 5 private OBS readbacks. Only the E runner creates the test sender."""
from contextlib import ExitStack, contextmanager
from hashlib import sha256
import json
import os
from pathlib import Path
import stat
import sys
from uuid import UUID

import numpy as np

REPO = Path(__file__).absolute().parents[3]
ROOT = REPO / "apps/runtime-player/local/Phase5/runtime"
sys.path.insert(0, str(REPO / "experiments/player-stage-phase4/verify/obs"))
from blend import analyze
from compare import CANVAS, LEFT, NATIVE, TOP
from export_png import encode
from run import acquire, digest  # Only Phase 4's pure frame matcher and hash.

SCALE = (0.5055555701255798, 0.5057291388511658)
MODES = (3, 4)
LABELS = {"first": ("2d", "3d", "return"), "restart": ("2d",)}


def options(args):
    if len(args) != 4 or args[0] != "--watch" or args[2] not in LABELS:
        raise ValueError("arguments")
    _, run_id, phase, sender_id = args
    for value in (run_id, sender_id):
        if str(UUID(value, version=4)) != value:
            raise ValueError("uuid")
    if run_id == sender_id:
        raise ValueError("duplicate-id")
    return run_id, phase, sender_id


def direct(path, directory=True):
    """Reject symlinks, junctions, other reparse points and aliased input files."""
    if not path.is_absolute() or ".." in path.parts:
        raise ValueError("path")
    for part in (*reversed(path.parents), path):
        info = part.lstat()
        if (stat.S_ISLNK(info.st_mode) or
                getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT):
            raise ValueError("indirect")
    if path.resolve(strict=True) != path:
        raise ValueError("alias")
    if directory:
        if not stat.S_ISDIR(info.st_mode):
            raise ValueError("directory")
    elif not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        raise ValueError("file")
    return path


def prepare(args):
    run_id, phase, sender_id = options(args)
    trial = direct(ROOT / run_id / phase)
    source = direct(trial / "receiver")
    folder = trial / "obs"
    folder.mkdir()  # A partial or completed result always owns this name.
    direct(folder)
    (folder / "png").mkdir()
    return source, folder, phase, "RiggingLab-Stage-test-" + sender_id


def original(source, label):
    path = direct(source / (label + ".rgba"), directory=False)
    if path.stat().st_size != np.prod(NATIVE):
        raise ValueError("source-size")
    return np.frombuffer(path.read_bytes(), np.uint8).reshape(NATIVE)


def write(folder, name, data):
    path = direct(folder) / name
    with path.open("xb") as out:
        out.write(data)
    if direct(path, directory=False).read_bytes() != data:
        raise IOError("readback")
    return sha256(data).hexdigest()


def record(folder, name, data):
    write(folder, name + ".json", json.dumps(data, indent=2, allow_nan=False).encode("ascii"))


def checks(result):
    """The mode 4 straight-vs-premultiplied colour discrepancy is a comparison."""
    verdict = {}
    for mode in MODES:
        metrics = result[str(mode)]
        scene = metrics["placement"]
        verdict[f"native-{mode}"] = (metrics["nativeAlphaMismatch"] == 0 and
                                     metrics["nativeRGBMax"] <= (1 if mode == 3 else 0))
        verdict[f"placement-{mode}"] = scene["outsideNonzero"] == 0 and scene["over2"] == 0
        for bg in ("black", "white"):
            row = metrics[bg]
            verdict[f"background-{mode}-{bg}"] = (
                row["alphaNot255"] == 0 and row["nativeCompositeOver1"] == 0 and
                row["transparent"]["max"] == row["opaque"]["max"] == 0)
            if mode == 3:
                verdict[f"straight-{bg}"] = row["partial"]["max"] == row["contour"]["max"] == 0
    return verdict


def save(folder, label, before, frames, polls):
    result = analyze(before, frames, SCALE)
    verdict = checks(result)
    hashes = {}
    for mode in MODES:
        for key in ("native", "placed", "black", "white"):
            raw = frames[mode][key].tobytes()
            stem = f"{label}-{mode}-{key}"
            hashes[stem + ".rgba"] = write(folder, stem + ".rgba", raw)
            if mode == 3 and key in ("black", "white"):
                png = encode(raw, hashes[stem + ".rgba"])
                hashes["png/" + stem + ".png"] = write(folder / "png", stem + ".png", png)
    record(folder, label, {"sourceSha256": digest(before), "polls": polls, "sha256": hashes,
                           "result": result, "checks": verdict})
    if not all(verdict.values()):
        raise ValueError("comparison")


def watch(lines, phase, source, folder, capture, notify):
    expected = LABELS[phase]
    previous, verified = {}, {}
    for line in lines:
        label = line.removesuffix("\n").removesuffix("\r")
        if verified:
            prior = expected[len(verified) - 1]
            # The runner writes the after-image only once it receives captured.
            if digest(original(source, prior + "-after")) != verified[prior]:
                raise ValueError("unstable")
        if len(verified) == len(expected):
            if label != "quit":
                raise ValueError("expected-quit")
            return verified
        if label != expected[len(verified)]:
            raise ValueError("sequence")
        before = original(source, label)
        fingerprint = digest(before)
        if label == "3d" and fingerprint == verified["2d"]:
            raise ValueError("stale-3d")
        if label == "return" and fingerprint != verified["2d"]:
            raise ValueError("return-mismatch")
        polls = {mode: {} for mode in MODES}
        try:
            frames = acquire(before, previous, capture, polls)
        except TimeoutError:
            record(folder, "timeout", {"label": label, "polls": polls})
            raise
        save(folder, label, before, frames, polls)
        verified[label] = fingerprint
        previous = {mode: frames[mode]["native"] for mode in MODES}
        notify({"captured": label})
    raise ValueError("missing-quit")


@contextmanager
def receivers(folder, sender, phase):
    # Validate again at the only native boundary. No user-supplied sender text
    # can be used as a name or a fallback.
    suffix = sender.removeprefix("RiggingLab-Stage-test-")
    if sender != "RiggingLab-Stage-test-" + str(UUID(suffix, version=4)):
        raise ValueError("sender")
    import render
    with render.host(folder) as (lib, initialized), ExitStack() as stack:
        render.bind_draw(lib)
        config = render.settings(lib, sender)
        choices = config["compositemode"]["choices"]
        poll = config["tickspeedlimit"]["default"]
        if choices.get("Default") != 3 or choices.get("Premultiplied Alpha") != 4 or poll != 100:
            raise RuntimeError("plugin-settings")
        sources = {mode: stack.enter_context(render.receiver(lib, sender, mode, poll))
                   for mode in MODES}
        if len(set(sources.values())) != 2:
            raise RuntimeError("duplicate-source")
        record(folder, "session", {"phase": phase, "sender": sender, "scale": SCALE,
                                   "canvas": CANVAS, "native": NATIVE, "left": LEFT, "top": TOP,
                                   "moduleInitialized": initialized, "poll": poll, "modes": MODES,
                                   "libobs": lib.obs_get_version_string().decode()})
        yield lambda mode: render.capture(lib, sources[mode], SCALE)


def observe(args, lines, notify):
    source, folder, phase, sender = prepare(args)
    step = "startup"
    try:
        os.environ["TEMP"] = os.environ["TMP"] = str(folder)
        os.chdir(folder)
        with receivers(folder, sender, phase) as capture:
            notify({"ready": True})
            step = "capture"
            verified = watch(lines, phase, source, folder, capture, notify)
            step = "shutdown"
        labels = list(verified)
        record(folder, "complete", {"labels": labels, "sourceRechecked": True,
                                    "verifiedPairsSha256": verified})
        notify({"complete": labels})
    except Exception as error:
        # Do not expose native messages, private paths or data in IPC or logs.
        reason = str(error) if type(error) is ValueError and str(error) in {
            "source-size", "comparison", "unstable", "sequence", "stale-3d",
            "return-mismatch", "missing-quit", "expected-quit", "indirect", "alias", "file"
        } else type(error).__name__
        record(folder, "incomplete", {"step": step, "reason": reason})
        raise


if __name__ == "__main__":
    public = os.fdopen(os.dup(sys.stdout.fileno()), "w", encoding="ascii")
    with open(os.devnull, "w") as sink:
        os.dup2(sink.fileno(), 1)
        os.dup2(sink.fileno(), 2)
    sys.stdout = sys.stderr = open(os.devnull, "w")

    def publish(data):
        print(json.dumps(data), file=public, flush=True)

    try:
        observe(sys.argv[1:], sys.stdin, publish)
    except Exception:
        sys.exit(1)
