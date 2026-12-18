"""Compare a static Unity RGBA PNG with a fresh frame from the Wave 1 sender."""

import argparse
import json
import subprocess
import sys
import tempfile
from functools import reduce
from pathlib import Path

from PIL import Image, ImageChops, ImageStat


HERE = Path(__file__).resolve().parent
PROBE = HERE.parents[1] / "player-2d-spout/native/out/probe.exe"
SENDER = "RiggingLab-W1-Remie3D"


def receive(directory, timeout_ms):
    raw = directory / "received.rgba"
    result = subprocess.run(
        [PROBE, "receive", SENDER, raw, str(timeout_ms)],
        capture_output=True, encoding="utf-8", errors="replace",
        timeout=timeout_ms / 1000 + 5, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    (directory / "probe.log").write_text(result.stdout + "\n" + result.stderr, encoding="utf-8")
    result.check_returncode()
    meta = json.loads(result.stdout.strip().split("\n")[-1])
    if not isinstance(meta, dict) or meta.get("name") != SENDER:
        raise ValueError("Unexpected sender")
    size = meta.get("width"), meta.get("height")
    if not all(type(n) is int and n > 0 for n in size):
        raise ValueError("Invalid frame dimensions")
    if raw.stat().st_size != size[0] * size[1] * 4:
        raise ValueError("Unexpected RGBA8 byte count")
    return meta, Image.frombytes("RGBA", size, raw.read_bytes())


def difference(reference, frame):
    delta = ImageChops.difference(reference, frame)
    stats = ImageStat.Stat(delta)
    peak = reduce(ImageChops.lighter, delta.split())
    return {
        "differentPixels": delta.width * delta.height - peak.histogram()[0],
        "maxError": [high for _, high in stats.extrema],
        "meanAbsoluteError": stats.mean,
    }


def verify(reference, directory, timeout_ms):
    with Image.open(reference) as sender:
        if sender.format != "PNG" or sender.mode != "RGBA":
            raise ValueError("Expected an RGBA PNG from Unity")
        sender.load()
        meta, frame = receive(directory, timeout_ms)
        sender.save(directory / "sender.png")
        frame.save(directory / "received.png")
        if frame.size != sender.size:
            raise ValueError(f"Unity {sender.size} and received {frame.size} sizes differ")

        hist = frame.getchannel("A").histogram()
        direct = difference(sender, frame)
        flipped = difference(sender, frame.transpose(Image.Transpose.FLIP_TOP_BOTTOM))
        report = {
            "probe": meta,
            "alpha": {"transparent": hist[0], "partial": sum(hist[1:255]), "opaque": hist[255]},
            "direct": direct,
            "flippedVertically": flipped,
            "pass": (
                hist[0] > 0 and hist[255] > 0
                and direct["differentPixels"] == 0 and flipped["differentPixels"] > 0
            ),
        }
        for color in ("black", "white"):
            background = Image.new("RGBA", frame.size, color)
            expected = Image.alpha_composite(background, sender).convert("RGB")
            actual = Image.alpha_composite(background, frame).convert("RGB")
            actual.save(directory / f"received-{color}.png")
            report[color] = difference(expected, actual)
        return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reference", type=Path, nargs="?", default=HERE.parent / "local/evidence/sender.png")
    parser.add_argument("--timeout-ms", type=int, default=10000)
    args = parser.parse_args()
    if args.timeout_ms <= 0:
        parser.error("--timeout-ms must be positive")
    root = HERE / "out"
    root.mkdir(exist_ok=True)
    directory = Path(tempfile.mkdtemp(dir=root, prefix="capture-"))
    print(directory, file=sys.stderr)
    try:
        report = verify(args.reference, directory, args.timeout_ms)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        report = {"pass": False, "error": str(error)}
    summary = json.dumps(report, indent=2)
    (directory / "report.json").write_text(summary + "\n", encoding="utf-8")
    print(summary)
    return 0 if report["pass"] else 1


if __name__ == "__main__":
    sys.exit(main())
