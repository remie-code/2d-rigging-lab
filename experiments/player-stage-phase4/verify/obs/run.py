"""Private libobs sources for one normal sender. No OBS profiles, output or sender."""
from contextlib import ExitStack
from hashlib import sha256
import json
import os
from pathlib import Path
import sys
from time import monotonic, sleep
from uuid import UUID, uuid4

import numpy as np

from blend import analyze, reference
from compare import NATIVE


ROOT = Path(__file__).resolve().parents[4] / "apps/runtime-player/local/Phase4/verify"
SENDER = "RiggingLab-Stage-tracking-default"
LABELS = ("2d", "3d", "return")
MODES = (3, 4)


def direct(path):
    if path.resolve(strict=True) != path:
        raise ValueError("Indirect path")
    return path


def options(args):
    if len(args) not in (2, 4) or args[0] != "--watch" or str(UUID(args[1], version=4)) != args[1]:
        raise ValueError("Expected a Spout run ID")
    scale = tuple(map(float, args[2:])) if len(args) == 4 else (0.505556, 0.505729)
    if tuple(round(value, 6) for value in scale) != (0.505556, 0.505729):
        raise ValueError("Recheck scene placement")
    return args[1], scale


def original(folder, label):
    file = direct(folder / (label + ".rgba"))
    if file.stat().st_size != np.prod(NATIVE):
        raise ValueError("Wrong raw size")
    return np.frombuffer(file.read_bytes(), np.uint8).reshape(NATIVE)


def digest(image):
    return sha256(image.tobytes()).hexdigest()


def classify(native, mode, raw, black, previous):
    if native is None:
        return "noSize"
    if not native.any():
        return "empty"
    if previous is not None and np.array_equal(native, previous):
        return "previous"
    if not np.array_equal(native[:, :, 3], raw[:, :, 3]):
        return "other"
    if mode == 4:
        matches = np.array_equal(native, raw)
    else:
        matches = np.abs(black - native[:, :, :3]).max() <= 1
    return "matched" if matches else "other"


def acquire(raw, previous, capture, counts, timeout=10):
    _, _, expected = reference(raw)
    deadline = monotonic() + timeout
    while monotonic() < deadline:
        frames = {}
        for mode in MODES:
            images = capture(mode)
            state = classify(images["native"] if images else None, mode, raw,
                             expected["black"], previous.get(mode))
            counts[mode][state] = counts[mode].get(state, 0) + 1
            if state == "matched":
                frames[mode] = images
        if len(frames) == 2 and monotonic() < deadline:
            return frames
        sleep(.05)
    raise TimeoutError("No matched pair")


def record(folder, name, data):
    with (folder / (name + ".json")).open("x", encoding="utf8") as out:
        json.dump(data, out, indent=2)


def watch(lines, source, folder, scale, capture, notify):
    previous, completed = {}, []
    for line in lines:
        label = line.strip()
        if completed:
            prior, before = completed[-1]
            if digest(original(source, prior + "-after")) != before:
                raise ValueError("Unstable independent source")
        if label == "quit" and len(completed) in (1, 3):
            return [key for key, _ in completed]
        if len(completed) == 3 or label != LABELS[len(completed)]:
            raise ValueError("Out of order")
        raw = original(source, label)
        before = digest(raw)
        if label == "return" and before != completed[0][1]:
            raise ValueError("Unstable returning 2D")
        counts = {mode: {} for mode in MODES}
        try:
            frames = acquire(raw, previous, capture, counts)
        except TimeoutError:
            record(folder, "timeout", {"label": label, "polls": counts})
            notify({"timeout": label, "polls": counts})
            raise
        result = analyze(raw, frames, scale)
        hashes = {}
        for mode, images in frames.items():
            for key, pixels in images.items():
                name = f"{label}-{mode}-{key}.rgba"
                with (folder / name).open("xb") as out:
                    out.write(pixels.tobytes())
                hashes[name] = digest(pixels)
        record(folder, label, {"sourceSha256": before, "polls": counts,
                               "sha256": hashes, "result": result})
        completed.append((label, before))
        previous = {mode: frames[mode]["native"] for mode in MODES}
        notify({"captured": label, "polls": counts})
    raise ValueError("Missing quit")


def run(args, notify):
    identifier, scale = options(args)
    source = direct(ROOT / identifier / "spout")
    folder = direct(ROOT) / str(uuid4())
    folder.mkdir()
    direct(folder)
    os.environ["TEMP"] = os.environ["TMP"] = str(folder)
    os.chdir(folder)
    import render
    with render.host(folder) as (lib, initialized), ExitStack() as stack:
        render.bind_draw(lib)
        config = render.settings(lib, SENDER)
        choices = config["compositemode"]["choices"]
        poll = config["tickspeedlimit"]["default"]
        if choices.get("Default") != 3 or choices.get("Premultiplied Alpha") != 4 or poll != 100:
            raise RuntimeError("Unexpected plugin settings")
        sources = {mode: stack.enter_context(render.receiver(lib, SENDER, mode, poll))
                   for mode in MODES}
        if len(set(sources.values())) != 2:
            raise RuntimeError("Duplicate source")
        record(folder, "session", {"spoutId": identifier, "scale": scale,
               "moduleInitialized": initialized, "poll": poll, "modes": MODES,
               "libobs": lib.obs_get_version_string().decode()})
        notify({"ready": folder.name, "moduleInitialized": initialized})
        labels = watch(sys.stdin, source, folder, scale,
                       lambda mode: render.capture(lib, sources[mode], scale), notify)
    record(folder, "complete", {"labels": labels, "sourceRechecked": True})
    notify({"complete": labels})


if __name__ == "__main__":
    # Suppress native logging and Python exception text, including local paths.
    public = os.fdopen(os.dup(sys.stdout.fileno()), "w", encoding="ascii")
    with open(os.devnull, "w") as sink:
        os.dup2(sink.fileno(), 1)
        os.dup2(sink.fileno(), 2)
    # WindowsConsoleIO cannot WriteConsole to a redirected NUL handle.
    sys.stdout = sys.stderr = open(os.devnull, "w")

    def publish(data):
        print(json.dumps(data), file=public, flush=True)

    try:
        run(sys.argv[1:], publish)
    except Exception as error:
        # Include only code locations in the verifier, never native messages or paths.
        trace = error.__traceback__
        steps = []
        while trace:
            name = Path(trace.tb_frame.f_code.co_filename).name
            if name in ("run.py", "render.py", "obs_host.py", "blend.py", "compare.py"):
                steps.append([name, trace.tb_lineno])
            trace = trace.tb_next
        publish({"error": "OBS observation incomplete", "steps": steps})
        sys.exit(1)
