"""Offline checks after build.ps1 and measure.ps1. Uses only local evidence."""
import hashlib
import json
import re

from PIL import Image, ImageChops, ImageStat

from prepare import GARMENT, KNOT, LOCAL, PROJECT, SOURCE, V31, strip_behaviours


def require(condition, label):
    if not condition:
        raise ValueError(label)


def main():
    evidence = LOCAL / "evidence"
    assets = PROJECT / "Assets"
    source = SOURCE / "Assets"
    hashes = json.loads((evidence / "source.json").read_text())
    for name in hashes:
        digest = hashlib.sha256((source / name).read_bytes()).hexdigest()
        require(digest == hashes[name], f"Authoring asset changed: {name}")
    require((assets / GARMENT).read_bytes() == (source / GARMENT).read_bytes(), "Garment changed")
    prefab = (assets / KNOT).read_text(encoding="utf8")
    require(prefab == strip_behaviours((source / KNOT).read_text(encoding="utf8")), "Prefab content")
    require("MonoBehaviour:" not in prefab and "blueprintId" not in prefab, "Unexpected VRC data")
    require(not list(assets.glob("Remie*/**/*.unity")), "Unexpected source scene")
    require(not list(assets.glob("Remie*/**/*.cs")), "Unexpected source scripts")
    build = (LOCAL / "build.log").read_text(encoding="utf8", errors="replace")
    counts = re.findall(r"\[Wave1\] (Tie\w+) (\d+) vertices", build)
    require(dict(counts) == dict(Tie01="102", Tie02="92", Tie03="75", Tie04="82", TieRoot="2"),
            "Unexpected knot weights")
    require("[Wave1] 69904 triangles" in build, "Unexpected triangle count")
    player = max(LOCAL.glob("player-*.log"), key=lambda p: p.stat().st_mtime)
    log = player.read_text(encoding="utf8", errors="replace")
    require(log.count("lilToon supported=True") == 5 and "[Wave1] sender closed" in log, "Player state")
    require((evidence / "reference.png").read_bytes() == (V31 / "knot-review/swing000.png").read_bytes(),
            "Wrong reference")
    reference, comparison, no_stride, no_crown = [
        Image.open(evidence / f"{name}.png").convert("RGB")
        for name in ("reference", "comparison", "without-stride", "without-crown")
    ]
    require(all(im.size == (640, 764) for im in (reference, comparison, no_stride, no_crown)), "Framing")
    delta = ImageChops.difference(reference, comparison)
    # The source uses Play Mode simulation. Report differences without imposing a perceptual score.
    arc = (124, 119)
    require(comparison.getpixel(arc) == no_stride.getpixel(arc) != no_crown.getpixel(arc), "Ribbon probe")
    with Image.open(evidence / "sender.png") as sender:
        require(sender.mode == "RGBA" and sender.size == (1280, 1280), "Sender format")
        alpha = sender.getchannel("A").histogram()
        require(alpha[0] and alpha[255] and sum(alpha[1:255]), "Unexpected alpha coverage")
    report = {
        "player": player.name, "sourceAssets": len(hashes),
        "referenceRgbMeanAbsoluteError": ImageStat.Stat(delta).mean,
        "referenceRgbPeakError": [hi for _, hi in ImageStat.Stat(delta).extrema],
        "arcPixel": arc, "arcRgbComparisonNoStrideNoCrown":
            [im.getpixel(arc) for im in (comparison, no_stride, no_crown)],
    }
    print(json.dumps(report, indent=2))
    (evidence / "check.json").write_text(json.dumps(report, indent=2), encoding="utf8")


if __name__ == "__main__":
    main()
