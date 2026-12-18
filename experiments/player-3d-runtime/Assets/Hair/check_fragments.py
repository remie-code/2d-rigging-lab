"""Find isolated white patches on the dark blouse. This is a visual review aid."""
import argparse
import csv
from pathlib import Path

import numpy as np
from PIL import Image

LOCAL = Path(__file__).resolve().parents[2] / "local"


def components(frame):
    with Image.open(frame) as image:
        rgb = np.asarray(image)
    mask = rgb[320:656, 100:620].min(axis=2) > 162
    transitions = np.diff(np.pad(mask.astype(np.int8), ((0, 0), (1, 1))), axis=1)
    starts = np.argwhere(transitions == 1).tolist()
    ends = np.argwhere(transitions == -1)[:, 1].tolist()
    parent = list(range(len(starts)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    # Join horizontal runs on consecutive rows, including diagonal neighbours.
    current, row = [], -1
    for i, ((y, x), end) in enumerate(zip(starts, ends, strict=True)):
        if y != row:
            previous = current if row == y - 1 else []
            current, row = [], y
        for left, right, j in previous:
            if x <= right and end >= left:
                parent[find(j)] = find(i)
        current.append((x, end, i))

    boxes = {}
    for i, ((y, x), end) in enumerate(zip(starts, ends, strict=True)):
        area, left, right, top, _ = boxes.get(find(i), (0, x, end, y, y))
        boxes[find(i)] = area + end - x, min(x, left), max(end, right), top, y
    for area, left, right, top, bottom in boxes.values():
        if area < 40 or top < 40 or bottom >= 335 or left < 85 or right > 435:
            continue
        # Require nearby dark clothing on both sides to reject the outer silhouette.
        line = rgb[320 + (top + bottom) // 2].max(axis=1)
        if (line[100 + left - 18:100 + left] < 75).sum() >= 4 and (
                line[100 + right:100 + right + 18] < 75).sum() >= 4:
            yield area, left + 100, top + 320, right + 100, bottom + 321


def shots(directory):
    result = set()
    for name in ("stills.csv", "clips.csv"):
        with (directory / name).open(encoding="utf-8-sig") as stream:
            for r in csv.DictReader(stream):
                result.add(f"{r['segment']}-{int(r['index']):04d}.jpg")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--hair", action="store_true", help="compare original and looser hair")
    mode.add_argument("--pendulum", action="store_true", help="compare looser hair and pendulum")
    options = parser.parse_args()
    before, after = ("dynamics", "dynamics-hair") if options.hair else ("motion", "dynamics")
    if options.pendulum:
        before, after = "dynamics-hair", "dynamics-pendulum"
    files = shots(LOCAL / before)
    if files != shots(LOCAL / after) or len(files) != 834:
        raise ValueError("Expected matching sets of 834 stills and video frames")
    for mode in (before, after):
        folder = LOCAL / mode / "frames"
        largest = [(max(components(folder / f), default=(0,)), f) for f in sorted(files)]
        print(mode, len(files), "frames")
        for size in (40, 200):
            print(f"  >= {size} px:", sum(box[0] >= size for box, _ in largest))
        for box, filename in sorted(largest, reverse=True)[:5]:
            print(" ", filename, "area and box:", box)


if __name__ == "__main__":
    main()
