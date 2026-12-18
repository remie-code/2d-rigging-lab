"""Pair the reviewed and candidate frames. All image paths come from the verified shot lists."""
import argparse
from functools import lru_cache
from pathlib import Path
import subprocess
from PIL import Image, ImageChops, ImageDraw, ImageFont, ImageStat

from prepare import baseline, location

FRONT = [(1, 7, 8), (2, 3, 6.7), (4, 1.4, 3.7), (5, 1.2, 4.2), (5, 5.4, 7.2),
         (6, 2.5, 5.6), (7, 16.4, 19.4), (7, 20.6, 21.7), (7, 23.6, 24.5)]
REFERENCE = baseline.RUNTIME / "local"
FPS = 20


@lru_cache
def font(size):
    return ImageFont.truetype("C:/Windows/Fonts/meiryo.ttc", size)


def audit(candidate):
    """Compare all the expected JPEGs, including poses outside the video excerpts."""
    run = Path("dynamics-pendulum")
    hold = Path("pendulum-hold")
    front = [f"{r['segment']}-{int(r['index']):04d}.jpg" for r in baseline.rows(REFERENCE / run / "profile.csv")]
    rear = [f"pendulum-{r['segment']}-{int(r['index']):04d}.jpg" for r in baseline.rows(REFERENCE / run / "rear.csv")]
    stopped = [f"pendulum-{s}-{i:03d}.jpg" for s in baseline.STOPS for i in range(87)]
    for folder, names in ((run / "frames", front), (run / "rear", rear),
                          (hold / "frames", stopped), (hold / "rear", stopped)):
        means, peaks = [], []
        for name in names:
            with Image.open(REFERENCE / folder / name) as a, Image.open(candidate / folder / name) as b:
                if a.size != b.size or b.format != "JPEG" or b.mode != "RGB":
                    raise ValueError(folder / name)
                delta = ImageChops.difference(a, b)
                means.append((sum(ImageStat.Stat(delta).mean) / 3, name))
                peaks.append((max(c[1] for c in delta.getextrema()), name))
        print(folder, len(names), "max RGB MAE", max(means), "peak", max(peaks), flush=True)


def pair(candidate, relative, caption, rear):
    width, height = (480, 560) if rear else (720, 840)
    panel = Image.new("RGB", (2 * width + 24, height + 96), "#141b27")
    draw = ImageDraw.Draw(panel)
    for x, root, title, ink in ((8, REFERENCE, "採用版　振り子", "#c4d3e5"),
                                (16 + width, candidate, "候補　Stage 3D", "#8ee4cf")):
        draw.text((x + width // 2, 22), title, font=font(22), anchor="mm", fill=ink)
        draw.rectangle((x, 44, x + width - 1, 47), fill=ink)
        with Image.open(root / relative) as image:
            if image.size != (width, height) or image.format != "JPEG":
                raise ValueError(root / relative)
            panel.paste(image, (x, 48))
    draw.text((15, height + 72), caption, font=font(19), anchor="lm", fill="#edf4fc")
    return panel


def recorded(candidate, rear, stills=False):
    folder = Path("dynamics-pendulum")
    if stills:
        selected = list(baseline.rows(REFERENCE / folder / "stills.csv"))
    else:
        shots = list(baseline.rows(REFERENCE / folder / "clips.csv"))
        selected = []
        for segment, start, end in baseline.motion.HAIR_CLIPS if rear else FRONT:
            first, last = round(start * FPS), round(end * FPS)
            cut = [r for r in shots if int(r["segment"]) == segment
                   and first <= round(float(r["time"]) * FPS) < last]
            if len(cut) != round((end - start) * FPS):
                raise ValueError(f"Missing shots in segment {segment}")
            selected.extend(cut)
    for row in selected:
        key = f"{row['segment']}-{int(row['index']):04d}"
        caption = f"収録再生　区間 {row['segment']}　{float(row['sample']):.3f} 秒　{key}"
        if row["tracked"] == "0":
            caption += "　追跡無効"
        path = folder / (f"rear/pendulum-{key}.jpg" if rear else f"frames/{key}.jpg")
        yield pair(candidate, path, caption, rear), key if stills else None


def stopped(candidate, rear):
    folder = Path("pendulum-hold")
    for stop in baseline.STOPS:
        for frame in range(87):
            key = f"{stop}-{frame:03d}"
            seconds = (frame - 26) / FPS
            caption = "収録再生" if seconds < 0 else "模擬停止　髪だけを更新"
            caption += f"　区間 2　{stop} 番　停止から {seconds:+.2f} 秒"
            path = folder / ("rear" if rear else "frames") / f"pendulum-{key}.jpg"
            yield pair(candidate, path, caption, rear), key if frame in (26, 32, 42, 86) else None


def encode(target, shots):
    width, height = (984, 656) if "rear" in target.stem else (1464, 936)
    command = ["ffmpeg", "-nostdin", "-v", "error", "-n", "-f", "rawvideo", "-pix_fmt", "rgb24",
               "-s", f"{width}x{height}", "-framerate", str(FPS), "-i", "-", "-an", "-c:v", "libx264",
               "-threads", "2", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p",
               "-movflags", "+faststart", str(target)]
    with subprocess.Popen(command, stdin=subprocess.PIPE) as encoder:
        for index, (panel, key) in enumerate(shots, 1):
            if key:
                panel.save(target.with_name(f"{target.stem}-{key}.jpg"), quality=97)
            encoder.stdin.write(panel.tobytes())
    if encoder.returncode:
        raise subprocess.CalledProcessError(encoder.returncode, command)
    print(target.name, index, f"{index / FPS:.2f}s")


def review(name):
    candidate = location(name)
    print("Bundle", (candidate / "completed").read_text().strip())
    # A numeric difference is reported for inspection. Invalid rows or mismatched controls abort.
    baseline.check(candidate)
    audit(candidate)
    target = candidate / "review"
    target.mkdir(exist_ok=False)
    for rear in (False, True):
        view = "rear" if rear else "front"
        encode(target / f"{view}.mp4", recorded(candidate, rear))
        encode(target / f"hold-{view}.mp4", stopped(candidate, rear))
        for panel, key in recorded(candidate, rear, stills=True):
            panel.save(target / f"{view}-{key}.jpg", quality=97)
    print(target)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("name")
    review(parser.parse_args().name)
