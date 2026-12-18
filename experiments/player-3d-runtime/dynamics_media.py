"""Review the exact same input samples with and without hair and tie motion."""
import argparse
import subprocess

from PIL import Image, ImageDraw

from motion import FPS, OUTPUT
from motion_media import BG, TEXT, OK, MUTED, LOST, NAMES, font
from review_dynamics import rows


def front(root, row):
    return root / "frames" / f"{row['segment']}-{int(row['index']):04d}.jpg"


def pair(left, right, width, height, heading, tracked=True):
    panel = Image.new("RGB", (width * 2 + 24, height + 78), BG)
    draw = ImageDraw.Draw(panel)
    draw.text((12, 5), heading, font=font(19), fill=TEXT if tracked else LOST)
    for x, path, title, color in ((8, left, "Wave 2   固定", MUTED), (16 + width, right, "Wave 3   揺れあり", OK)):
        with Image.open(path) as image:
            panel.paste(image.resize((width, height), Image.Resampling.LANCZOS), (x, 38))
        draw.text((x + 4, height + 44), title, fill=color, font=font(17))
    return panel


def pose(root, row, width):
    seg = int(row["segment"])
    tracked = row["tracked"] == "1"
    title = f"{seg}   {NAMES[seg]}     {float(row['sample']):.3f} s"
    if not tracked:
        title += "     追跡停止中"
    return pair(front(OUTPUT, row), front(root, row), width, width * 7 // 6, title, tracked)


def grid(path, panels, columns):
    w, h = panels[0].size
    sheet = Image.new("RGB", (columns * w, -(-len(panels) // columns) * h), BG)
    for i, panel in enumerate(panels):
        sheet.paste(panel, (i % columns * w, i // columns * h))
    sheet.save(path, quality=97)


def make(root, preview):
    dest = root / "review"
    dest.mkdir(exist_ok=True)
    lookup = {(r["segment"], int(r["index"])): r for r in rows(root / "stills.csv")}
    for name, keys in {
        "contacts": [(2, 204), (4, 91), (5, 363)],
        "reverse": [(2, 204), (2, 270), (2, 339), (2, 390), (2, 459), (3, 51)],
        "rest": [(1, 389), (3, 180), (6, 182), (7, 998)],
        "reach": [(5, 30), (5, 128), (5, 250), (5, 363)],
    }.items():
        grid(dest / (name + ".jpg"),
             [pose(root, lookup[str(seg), idx], 420 if name == "contacts" else 300) for seg, idx in keys],
             1 if name == "contacts" else 2)
    samples = [r for r in rows(root / "samples.csv") if r["segment"] == "5"]
    panels = []
    for i in (30, 128, 191, 250, 363, 420):
        r = samples[i]
        title = (f"5   {float(r['time']):.3f} s    胸基準の先端 Z  {float(r['tie_tip_z_mm']):+.1f} mm"
                 f"    中段と胸の代理形状の隙間  {float(r['tie_mid_gap_mm']):.1f} mm")
        panels.append(pair(root / f"profile/fixed-{i:04d}.png", root / f"profile/driven-{i:04d}.png",
                           360, 360, title))
    grid(dest / "tie.jpg", panels, 2)
    if preview:
        return
    clips = rows(root / "clips.csv")
    for segment in range(1, 8):
        frames = [r for r in clips if int(r["segment"]) == segment]
        args = ["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
                "-s", "984x638", "-framerate", str(FPS), "-i", "-", "-an", "-c:v", "libx264",
                "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", "-threads", "2",
                "-movflags", "+faststart", str(dest / f"compare-{segment}.mp4")]
        with subprocess.Popen(args, stdin=subprocess.PIPE, creationflags=subprocess.CREATE_NO_WINDOW) as video:
            for r in frames:
                video.stdin.write(pose(root, r, 480).tobytes())
        if video.returncode:
            raise RuntimeError(f"Segment {segment} failed")
        print(segment, len(frames), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", nargs="?", default="dynamics", choices=["dynamics", "dynamics-preview"])
    mode = parser.parse_args().mode
    make(OUTPUT.parent / mode, mode == "dynamics-preview")
