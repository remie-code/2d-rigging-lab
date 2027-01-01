"""Recreate the four offline comparisons from the approved 2D references and Unity JPGs."""

import argparse
import hashlib
import json
from pathlib import Path
import subprocess
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parent.parent
ARCHIVE_SHA = "664bf4c9edcadbc0cbb6a8cc759751d00293f5addfa01bfe820f922352d54b2d"


def label(text, x, y, size, color="white"):
    return f",drawtext=fontfile='C\\:/Windows/Fonts/meiryob.ttc':text='{text}':fontsize={size}:fontcolor={color}:x={x}-tw/2:y={y}-th/2"


def render(root, row):
    title, lines = row["title"], row["lines"]
    cut = row["starts"][-1] if len(lines) == 2 else 100

    def encode(name, views, filters, labels=None, w=None, h=None):
        cmd = ["ffmpeg", "-v", "error", "-y", "-i", "ref.mp4"]
        for view in views:
            cmd += ["-framerate", "40", "-i", f"%03d{view}.jpg"]
        if labels:
            filters += ",pad=iw:ih+136:0:60:0x20212e"
            for x, text in labels:
                filters += label(text, x, 29, 23, "0x95ebd9" if "3D" in text else "white")
            filters += label(lines[0], w // 2, h + 97, 27) + f":enable='lt(t,{cut})'"
            filters += label(lines[-1], w // 2, h + 97, 27) + f":enable='gte(t,{cut})'"
            filters += ",drawbox=x=0:y=ih-4:w=iw:h=4:color=0x474459:t=fill"
        cmd += ["-filter_complex", filters + ",format=yuv420p[v]", "-map", "[v]", "-map", "0:a",
                "-t", str(row["duration"] / 1000), "-c:a", "copy", "-c:v", "libx264",
                "-crf", "15", "-preset", "veryfast", "-movflags", "+faststart", name + ".mp4"]
        subprocess.run(cmd, cwd=root, check=True)
        meta = subprocess.check_output(["ffprobe", "-v", "error", "-of", "json", "-show_streams",
                                        name + ".mp4"], cwd=root)
        video, audio = json.loads(meta)["streams"]
        if (int(video["nb_frames"]) != len(row["mouth"]) or video["avg_frame_rate"] != "40/1"
                or abs(float(audio["duration"]) - row["duration"] / 1000) >= .05):
            raise ValueError((row["id"], name))

    encode("front", "p", "[0:v]crop=484:570:694:68,scale=728:858[a];[1:v]crop=452:532:190:68,scale=728:858[b];"
           "[a][b]hstack,drawbox=x=727:y=0:w=2:h=ih:color=0xb8b6c6:t=fill",
           [(364, "2D　登録版"), (1092, "3D　試作版")], 1456, 858)
    encode("pair", "p", "[0:v]crop=624:660:624:60,scale=832:880[a];[1:v]crop=584:618:124:60,scale=832:880[b];"
           "[a][b]hstack,drawbox=x=831:y=0:w=2:h=ih:color=0xb8b6c6:t=fill",
           [(416, "2D　登録版"), (1248, "3D　" + title)], 1664, 880)
    encode("angles", "pqsf", "[1:v]crop=554:880:138:0[a];[2:v]crop=554:880:168:0[b];"
           "[3:v]crop=554:880:184:0[c];[4:v]scale=502:880[d];[a][b][c][d]hstack=inputs=4"
           + "".join(f",drawbox=x={x}:y=0:w=2:h=ih:color=0xb8b6c6:t=fill" for x in (553, 1107, 1661)),
           [(277, "3D　正面"), (831, "斜め 43°"), (1385, "側面"), (1913, "全身")], 2164, 880)
    encode("stream", "p", "[0:v]crop=484:660:694:60,scale=528:720[a];[1:v]crop=452:618:190:60,scale=528:720[b];"
           "[a][b]hstack,pad=1920:1080:432:360:0x191a24,drawbox=x=959:y=360:w=2:h=720:color=0xb8b6c6:t=fill"
           + label(f"{row['id']}    /    {title}", 960, 100, 30, "0x95ebd9")
           + label("".join(lines), 960, 185, 37) + label("2D　登録版", 696, 310, 25)
           + label("3D　試作版", 1224, 310, 25, "0x95ebd9"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--take", type=int, choices=range(1, 53))
    parser.add_argument("--refs-only", action="store_true")
    args = parser.parse_args()
    if not (ROOT / "suite/01/ready").is_file():
        parser.error("Run this from the prepared output folder")
    with args.archive.open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != ARCHIVE_SHA:
            parser.error("The reference archive differs from the original 2D comparison set")
    rows = json.loads((ROOT / "suite/timing.json").read_text(encoding="utf8"))
    with ZipFile(args.archive) as archive:
        for row in rows:
            i = row["id"]
            if args.take and args.take != i:
                continue
            folder = ROOT / (f"take{i}" if 47 <= i <= 50 else f"suite/{i:02}")
            (folder / "ref.mp4").write_bytes(archive.read(f"videos/{i:02}/comparison.mp4"))
            if not args.refs_only:
                render(folder, row)
            print(i, flush=True)
