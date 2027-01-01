"""Build the six synchronized 30 fps comparisons for links/index.html."""

import argparse
from pathlib import Path
import subprocess


def encode(paths, filters, name):
    cmd = ["ffmpeg", "-v", "error", "-y"]
    for path in paths:
        cmd += ["-framerate", "30", "-i", str(path)]
    subprocess.run(cmd + ["-filter_complex", filters + ",format=yuv420p", "-frames:v", "360",
                          "-c:v", "libx264", "-crf", "15", "-movflags", "+faststart", name + ".mp4"],
                   check=True)


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--old", type=Path, help="Optional t18 links directory containing folders 1 to 6")
args = parser.parse_args()
for n in range(1, 7):
    root = Path(str(n))
    encode([root / f"%03d{view}.jpg" for view in "pfs"],
           "[0:v]pad=720:1008:0:72[p];[2:v]pad=720:1008:0:72[s];[p][1:v][s]hstack=inputs=3", str(n))
    for view in "pfs":
        filename = f"%03d{view}.jpg"
        if n == 1:
            encode([Path("7") / filename, root / filename], "hstack=inputs=2", "c" + view)
        if args.old:
            encode([args.old / root / filename, root / filename], "hstack=inputs=2", f"old{n}{view}")

page = Path("index.html")
text = page.read_text(encoding="utf8").replace('id="old" hidden', 'id="old"')
if not args.old:
    text = text.replace('id="old"', 'id="old" hidden')
page.write_text(text, encoding="utf8")
