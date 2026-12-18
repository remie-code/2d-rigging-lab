"""Build annotated offline review media from the same fixed camera renders."""
from functools import lru_cache
import csv
import math
import subprocess

from PIL import Image, ImageDraw, ImageFont

from motion import FPS, LABELS, OUTPUT
from review_motion import frame_path, table

BG = "#121a26"
TEXT = "#edf4fc"
MUTED = "#afc0d2"
OK = "#7be3ce"
LOST = "#ffbd79"
NAMES = ["", "正面", "傾きと反転", "横向きと追跡停止", "上下と追跡再開", "前傾と戻り", "笑み・瞬き・発音", "自由動作と会話"]
DEST = OUTPUT / "review"


@lru_cache
def font(size):
    return ImageFont.truetype("C:/Windows/Fonts/meiryo.ttc", size)


def sheet(name, items, columns, box, width):
    height = round(width * (box[3] - box[1]) / (box[2] - box[0]))
    canvas = Image.new("RGB", (columns * (width + 4) - 4, math.ceil(len(items) / columns) * (height + 40)), BG)
    draw = ImageDraw.Draw(canvas)
    for i, (path, label, tracked) in enumerate(items):
        x, y = i % columns * (width + 4), i // columns * (height + 40)
        with Image.open(path) as frame:
            canvas.paste(frame.crop(box).resize((width, height), Image.Resampling.LANCZOS), (x, y))
        draw.text((x + 8, y + height + 6), label, font=font(16), fill=TEXT if tracked else LOST)
    canvas.save(DEST / f"{name}.jpg", quality=96)


def stills():
    rows = table("stills.csv")
    for seg in range(1, 8):
        items = []
        for row in rows:
            if int(row["segment"]) != seg:
                continue
            tracked = row["tracked"] == "1"
            label = f"{seg}   {float(row['sample']):.3f} s" + ("" if tracked else "   追跡停止")
            items.append((frame_path(row), label, tracked))
        sheet(f"body-{seg}", items, min(5, len(items)), (0, 0, 720, 840), 300)
        if seg >= 5:
            sheet(f"face-{seg}", items, min(4, len(items)), (200, 183, 520, 447), 320)
    vowels = [(OUTPUT / f"frames/vowel-{label}.jpg", title, True)
              for label, title in zip(LABELS, ["中立", "あ", "い", "う", "え", "お"])]
    sheet("vowels-mean", vowels, 3, (232, 182, 488, 410), 320)


def waist_comparison():
    # The initial run rendered the preceding pose. Match it by source index,
    # not by its (incorrect) filename. This archive only exists on the test PC.
    before = OUTPUT.parent / "wave2-before"
    if not (before / "actual-poses.csv").is_file():
        return
    items = []
    with (before / "actual-poses.csv").open() as stream:
        for row in csv.DictReader(stream):
            original = row["initialCapture"]
            if original not in {"4-0091.jpg", "5-0250.jpg", "5-0266.jpg", "7-0155.jpg"}:
                continue
            segment = original.split("-")[0]
            actual = f"{segment}-{int(row['previousRenderedIndex']):04d}.jpg"
            stamp = f"{segment}   {float(row['previousRenderedSeconds']):.3f} s"
            items.append((before / original, f"{stamp}   修正前", True))
            items.append((OUTPUT / "frames" / actual, f"{stamp}   修正後", True))
    sheet("waist", items, 2, (240, 564, 480, 684), 480)


def annotate(row, sample, neutral):
    seg = int(row["segment"])
    tracked = row["tracked"] == "1"
    canvas = Image.new("RGB", (960, 576), BG)
    with Image.open(frame_path(row)) as source:
        canvas.paste(source.resize((480, 560), Image.Resampling.LANCZOS), (8, 8))
        canvas.paste(source.crop((136, 128, 584, 456)), (500, 64))
    draw = ImageDraw.Draw(canvas)
    draw.text((504, 16), f"{seg:02d}   {NAMES[seg]}", font=font(21), fill=TEXT)
    draw.text((832, 18), f"{float(row['sample']):06.3f} s", font=font(19), fill=MUTED)
    status = "追跡中" if tracked else "追跡停止中"
    draw.text((506, 405), status, font=font(18), fill=OK if tracked else LOST)
    draw.text((690, 405), "上半身と顔　固定カメラ", font=font(17), fill=MUTED)
    if seg <= 5:
        labels = ["頭の傾き", "左右向き", "上下向き", "前後移動"]
        keys = ["head_z", "head_y", "head_x", "position_z"]
        values = [(float(sample[k]) - float(neutral[k])) for k in keys]
        readings = [f"{v:+.1f}°" for v in values[:3]] + [f"{100 * values[3]:+.1f} cm"]
        if not tracked:
            readings = ["－"] * 4
        caption = "正面の基準値からの入力差"
    else:
        labels = ["瞬き", "笑み閉じ", "あ", "い", "う", "え", "お"]
        keys = ["face_blink", "face_eye_smile", "face_a", "face_i", "face_u", "face_e", "face_o"]
        readings = [f"{float(sample[k]):.2f}" for k in keys]
        caption = "表情と母音の出力値"
    draw.line((506, 441, 942, 441), fill="#354555")
    draw.text((506, 449), caption, font=font(15), fill=MUTED)
    for i, (label, reading) in enumerate(zip(labels, readings)):
        x = 506 + (110 * i if seg <= 5 else [0, 65, 155, 213, 271, 329, 387][i])
        draw.text((x, 482), label, font=font(16), fill=MUTED)
        draw.text((x, 512), reading, font=font(19), fill=TEXT)
    return canvas


def videos():
    neutral = table("neutral.csv")[0]
    samples = {seg: [] for seg in range(1, 8)}
    for row in table("samples.csv"):
        samples[int(row["segment"])].append(row)
    plan = table("clips.csv")
    for seg in samples:
        rows = [row for row in plan if int(row["segment"]) == seg]
        args = ["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "rawvideo",
                "-pix_fmt", "rgb24", "-s", "960x576", "-framerate", str(FPS), "-i", "-",
                "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "16",
                "-pix_fmt", "yuv420p", "-threads", "2", "-movflags", "+faststart",
                str(DEST / f"segment-{seg}.mp4")]
        with subprocess.Popen(args, stdin=subprocess.PIPE, creationflags=subprocess.CREATE_NO_WINDOW) as encoder:
            for row in rows:
                image = annotate(row, samples[seg][int(row["index"])], neutral)
                encoder.stdin.write(image.tobytes())
        if encoder.returncode:
            raise RuntimeError(f"Encoding segment {seg} failed")
        print(seg, len(rows), len(rows) / FPS, flush=True)


if __name__ == "__main__":
    DEST.mkdir(exist_ok=True)
    stills()
    waist_comparison()
    videos()
