"""Join two completed render jobs after checking their inputs, clocks and actual image pairs."""
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
import json
import sys

from PIL import Image, ImageChops, ImageStat

from paired import BASE, private, encode
from recorded import adapters
from timeline import draw_times, require


def clocks(a, b, entry):
    expected = draw_times(entry["durationUs"])
    seen = 0
    for l, r, (index, stamp) in zip(a, b, expected, strict=True):
        require(l["frame"] == r["frame"] == index and l["tUs"] == r["tUs"] == stamp)
        require(l["face"] == r["face"] and (not l["face"] or l["face"]["t_us"] <= stamp))
        for frame, hand in zip(l["observations"], r["observations"], strict=True):
            item = hand["observation"]
            require(frame["seq"] == seen and item["seq"] == seen + 1
                    and frame["t_us"] == item["captureUs"] <= stamp and hand["motionMirror"] is False)
            seen += 1
    require(index + 1 == entry["drawCount"] and seen == entry["video"])


def compare_images(a, b):
    images = []
    for contents in (a, b):
        with Image.open(BytesIO(contents), formats=("PNG",)) as image:
            require(image.size == (960, 540) and not image.is_animated)
            rgb = image.convert("RGB")
            require(any(high-low > 20 for low,high in rgb.getextrema()))
            images.append(rgb)
    diff = ImageChops.difference(*images)
    return sum(ImageStat.Stat(diff).mean) / 3


def collect(run, product, prefix=None, b_prefix=None):
    rec, replay = adapters()
    job = private(run, product)
    other = BASE / "B" / product
    require(bool(prefix) == bool(b_prefix))
    destination = job
    if prefix:
        destination = private(prefix, b_prefix)
        replacement = BASE / "B" / b_prefix
        rec.read(destination/"prefix.done")
        rec.read(replacement/"done")
        for new, old, side in ((destination, job, "left"), (replacement, other, "right")):
            rec.directory(new/"talk"/side)
            require(rec.read(new/"talk"/(side+".jsonl")) == rec.read(old/"talk"/(side+".jsonl")))
            require(rec.read(new/"talk"/side/"00000001.png") == rec.read(old/"talk"/side/"00000001.png"))
    for flag in (job/"paired.json", job/"left.done", other/"done"):
        rec.read(flag)
    ledger = json.loads(rec.read(job.parent / "w1-inputs.json"))
    manifest = dict(version=1, width=960, height=540, fps=60, segments=[])
    stats = {}
    for name in replay.SEGMENTS:
        print("Verifying", name, flush=True)
        folder = rec.directory(job/name)
        product_dir = rec.directory(other/name)
        entry = ledger["clips"][name]
        require(rec.read(folder/"right.jsonl") == rec.read(product_dir/"right.jsonl"))
        clocks(rec.lines(folder/"left.jsonl"), rec.lines(folder/"right.jsonl"), entry)
        count = entry["drawCount"]
        left = rec.directory(folder/"left")
        right = rec.directory(product_dir/"right")
        files = [f"{i:08}.png" for i in range(count)]
        for path in (left, right):
            require(sorted(f.name for f in path.glob("*.png")) == files)
        target = destination/name
        if prefix and name != "talk":
            target.mkdir()
            (target/"left").mkdir()
        output = target/"right"
        output.mkdir()

        def verify(filename):
            first = prefix and name == "talk" and filename == "00000000.png"
            a = rec.read((target/"left" if first else left)/filename)
            b = rec.read((replacement/"talk/right" if first else right)/filename)
            value = compare_images(a, b)
            if prefix and not (name == "talk" and filename in ("00000000.png", "00000001.png")):
                with (target/"left"/filename).open("xb") as dest:
                    dest.write(a)
            with (output/filename).open("xb") as dest:
                dest.write(b)
            return value

        with ThreadPoolExecutor(max_workers=5) as pool:
            values = list(pool.map(verify, files))
        stats[name] = dict(meanAbsolutePixelError=sum(values)/count, maxError=max(values),
                           worstFrame=values.index(max(values)), identicalFrames=values.count(0))
        manifest["segments"].append(dict(name=name, count=count))
    with (destination/"render-check.json").open("x") as stream:
        stream.write(encode(dict(baseline=run, product=product, firstProduct=b_prefix, segments=stats)))
    with (destination/"comparison.json").open("x") as stream:
        stream.write(encode(manifest))


if __name__ == "__main__":
    try:
        collect(*sys.argv[1:])
    except Exception as error:
        import traceback
        print("Pair validation failed:", type(error).__name__,
              [item.lineno for item in traceback.extract_tb(error.__traceback__)])
        raise SystemExit(1)
    print("Comparison ready.")
