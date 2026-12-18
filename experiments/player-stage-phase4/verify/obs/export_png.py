"""Losslessly package completed black/white RGBA readbacks for local viewing."""
from hashlib import sha256
from io import BytesIO
import json
import sys
from uuid import UUID

from PIL import Image

from run import LABELS, MODES, NATIVE, ROOT, direct


def encode(raw, expected):
    height, width, channels = NATIVE
    if len(raw) != height * width * channels or sha256(raw).hexdigest() != expected:
        raise ValueError("Invalid readback")
    encoded = BytesIO()
    Image.frombytes("RGBA", (width, height), raw).save(encoded, format="PNG")
    with Image.open(encoded) as check:
        if check.mode != "RGBA" or check.size != (width, height) or check.tobytes() != raw:
            raise ValueError("PNG round trip failed")
    return encoded.getvalue()


def export(identifier):
    if str(UUID(identifier, version=4)) != identifier:
        raise ValueError("Expected OBS run UUID")
    folder = direct(ROOT / identifier)
    complete = json.loads(direct(folder / "complete.json").read_text(encoding="utf8"))
    if complete != {"labels": list(LABELS), "sourceRechecked": True}:
        raise ValueError("Incomplete OBS run")
    files = {}
    for label in LABELS:
        hashes = json.loads(direct(folder / (label + ".json")).read_text(encoding="utf8"))["sha256"]
        for mode in MODES:
            for bg in ("black", "white"):
                stem = f"{label}-{mode}-{bg}"
                name = stem + ".rgba"
                files[stem + ".png"] = encode(direct(folder / name).read_bytes(), hashes[name])
    output = folder / "png"
    output.mkdir()
    for name, data in files.items():
        path = direct(output) / name
        with path.open("xb") as out:
            out.write(data)
        if direct(path).read_bytes() != data:
            raise ValueError("PNG write failed")
    return len(files)


if __name__ == "__main__":
    try:
        identifier, = sys.argv[1:]
        print(json.dumps({"verifiedPNG": export(identifier)}))
    except Exception:
        sys.exit("PNG export incomplete")
