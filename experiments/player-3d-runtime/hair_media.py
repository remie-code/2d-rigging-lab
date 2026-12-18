"""Time-matched upper-body and rear comparisons from offline renders only."""
import argparse
import subprocess

from PIL import Image, ImageDraw

from motion import FPS, HAIR_CLIPS, OUTPUT
from motion_media import BG, MUTED, NAMES, OK, TEXT, font
from review_dynamics import rows
from review_hair import BASE

SIZE = (984, 1096)


def compare(root, row):
    segment = int(row["segment"])
    key = f"{segment}-{int(row['index']):04d}.jpg"
    panel = Image.new("RGB", SIZE, BG)
    draw = ImageDraw.Draw(panel)
    for i, (folder, label, color, tag) in enumerate([
        (BASE, "これまで", MUTED, "original"), (root, "髪の揺れを強く", OK, "loose")
    ]):
        x = 8 + 488 * i
        draw.text((x + 240, 24), label, anchor="mm", fill=color, font=font(22))
        with Image.open(folder / "frames" / key) as front:
            view = front.crop((0, 80, 720, 800))
            panel.paste(view.resize((480, 480), Image.Resampling.LANCZOS), (x, 46))
        with Image.open(root / "rear" / f"{tag}-{key}") as rear:
            panel.paste(rear.crop((0, 26, 480, 550)), (x, 534))
    draw.text((14, 1076), NAMES[segment], font=font(18), anchor="lm", fill=TEXT)
    draw.text((970, 1076), f"区間 {segment}     {float(row['sample']):.3f} 秒", font=font(17), anchor="rm", fill=MUTED)
    return panel


def make(mode):
    root = OUTPUT.parent / mode
    dest = root / "review"
    dest.mkdir(exist_ok=True)
    stills = rows(root / "stills.csv")
    for r in stills:
        if (int(r["segment"]), int(r["index"])) in {
                (1, 389), (2, 204), (2, 270), (2, 390), (2, 459), (4, 91), (5, 128), (5, 363), (7, 998)}:
            compare(root, r).save(dest / f'{r["segment"]}-{int(r["index"]):04d}.jpg', quality=97)
    if mode.endswith("-preview"):
        return
    all_clips = rows(root / "clips.csv")
    clips = [r for seg, start, stop in HAIR_CLIPS for r in all_clips
             if int(r["segment"]) == seg and start <= float(r["time"]) < stop]
    if len(clips) != sum(round((stop - start) * FPS) for _, start, stop in HAIR_CLIPS):
        raise ValueError("Incomplete clips")
    args = ["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
            "-s", f"{SIZE[0]}x{SIZE[1]}", "-framerate", str(FPS), "-i", "-", "-an", "-c:v", "libx264",
            "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", "-threads", "2",
            "-movflags", "+faststart", str(dest / "hair.mp4")]
    with subprocess.Popen(args, stdin=subprocess.PIPE, creationflags=subprocess.CREATE_NO_WINDOW) as encoder:
        for row in clips:
            encoder.stdin.write(compare(root, row).tobytes())
    if encoder.returncode:
        raise RuntimeError("Encoding failed")
    print(dest / "hair.mp4", len(clips), len(clips) / FPS)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", nargs="?", default="dynamics-hair", choices=["dynamics-hair", "dynamics-hair-preview"])
    make(parser.parse_args().mode)
