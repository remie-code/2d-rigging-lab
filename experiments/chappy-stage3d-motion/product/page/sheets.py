"""Collect selected decoded frames from the finished silent comparisons."""

import argparse
import subprocess
from pathlib import Path

from render import FPS, SCENES

MAIN = [("think-e3", n) for n in (108, 135, 150, 157, 180)]
OTHERS = [("turn-think", 147), ("lean-startle", 122), ("wry", 99),
          ("rise-e3", 80), ("release-e3", 195), ("third", 164)]


def sheet(root, view, title, tiles):
    target = root / "encode" / "screens" / f"{title}-{view}.png"
    target.parent.mkdir(parents=True, exist_ok=True)
    cmd = ["ffmpeg", "-v", "error", "-xerror", "-y", "-filter_complex_threads", "2"]
    filters = []
    width = (360 if view == "f" else 432) * (3 if title == "main" else 2)
    for i, (scene, frame) in enumerate(tiles):
        movie = root / "review" / f"{scene}-{view}.mp4"
        cmd += ["-threads", "1", "-i", movie]
        caption = f"{SCENES[scene]['title']}     {frame / FPS:.2f} 秒   /   {frame} f"
        filters.append(f"[{i}:v]trim=start_frame={frame}:end_frame={frame+1},setpts=PTS-STARTPTS,"
                       f"scale={width}:-2,pad=iw+8:ih+46:4:46:color=0x151520,"
                       f"drawtext=fontfile='C\\:/Windows/Fonts/meiryob.ttc':text='{caption}':"
                       f"fontsize=23:fontcolor=white:x=16:y=23-th/2[t{i}]")
    stack = "vstack=inputs=5" if title == "main" else "xstack=inputs=6:grid=2x3"
    filters.append("".join(f"[t{i}]" for i in range(len(tiles))) + stack)
    subprocess.run(cmd + ["-filter_complex", ";".join(filters), "-frames:v", "1",
                          "-threads", "1", "-update", "1", target], check=True)
    print(target)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("--main-only", action="store_true")
    args = parser.parse_args()
    for view in "psf":
        sheet(args.root, view, "main", MAIN)
        if not args.main_only:
            sheet(args.root, view, "others", OTHERS)
