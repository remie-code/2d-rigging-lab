"""Decode each bookmarked frame at native size, then lay out eight paired shots per sheet."""

import argparse
from pathlib import Path
import subprocess

from render import FPS, VIEWS, catalog


def extract(work, item, view):
    stem = item["id"] + "-" + view
    dest = work / "encode/frames" / f"{stem}.png"
    dest.parent.mkdir(parents=True, exist_ok=True)
    # Every 40 Hz timestamp is an exact multiple of 25 ms.
    stamp = item["point"][0] / FPS
    subprocess.run(["ffmpeg", "-v", "error", "-xerror", "-y", "-ss", f"{stamp:.3f}", "-threads", "1",
                    "-i", work / "review" / f"{stem}.mp4", "-frames:v", "1", "-threads", "1",
                    "-update", "1", dest], check=True)


def sheet(work, items, view):
    first, last = items[0]["id"], items[-1]["id"]
    dest = work / "encode/sheets" / f"{first}-{last}-{view}.png"
    dest.parent.mkdir(parents=True, exist_ok=True)
    width = 600 if view == "f" else 760
    cmd = ["ffmpeg", "-v", "error", "-xerror", "-y", "-filter_complex_threads", "2"]
    filters = []
    for i, row in enumerate(items):
        cmd += ["-threads", "1", "-i", work / "encode/frames" / f"{row['id']}-{view}.png"]
        frame = row["point"][0]
        text = f"{row['id']}　{row['title']}　　{frame / FPS:.3f} 秒   /   {frame} f"
        filters.append(f"[{i}:v]scale={width}:-2,pad=iw+8:ih+44:4:44:color=0x151520,"
                       f"drawtext=fontfile='C\\:/Windows/Fonts/meiryob.ttc':text='{text}':"
                       f"fontsize=21:fontcolor=white:x=14:y=22-th/2[t{i}]")
    filters.append("".join(f"[t{i}]" for i in range(len(items))) + f"xstack=inputs={len(items)}:grid=2x{len(items)//2}")
    subprocess.run(cmd + ["-filter_complex", ";".join(filters), "-frames:v", "1", "-threads", "1",
                          "-update", "1", dest], check=True)
    print(dest, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("work", type=Path)
    parser.add_argument("--take", type=int, choices=range(1, 53), action="append",
                        help="Regenerate only the sheets containing these numbers")
    args = parser.parse_args()
    rows = catalog()
    for i in range(0, len(rows), 8):
        group = rows[i:i+8]
        if args.take and not any(int(row["id"]) in args.take for row in group):
            continue
        for view in VIEWS:
            for item in group:
                extract(args.work, item, view)
            sheet(args.work, group, view)


if __name__ == "__main__":
    main()
