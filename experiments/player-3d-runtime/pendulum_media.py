"""Real-time A/B video. Keep the stop trials separate from uninterrupted takes."""
import argparse
import subprocess

from PIL import Image, ImageDraw

from motion import FPS, HAIR_CLIPS, OUTPUT
from motion_media import BG, MUTED, NAMES, OK, TEXT, font
from review_dynamics import rows
from review_pendulum import BASE, MODES, TRIALS


def pair(paths, back, label, stamp, held=False):
    width, height = (480, 560) if back else (612, 612)
    panel = Image.new("RGB", (2 * width + 24, height + 108), BG)
    draw = ImageDraw.Draw(panel)
    for i, (path, title, color) in enumerate(zip(paths, ("前回の調整版", "振り子版"), (MUTED, OK), strict=True)):
        x = 8 + i * (width + 8)
        draw.text((x + width // 2, 25), title, font=font(22), anchor="mm", fill=color)
        draw.rectangle((x, 49, x + width - 1, 51), fill=color)
        with Image.open(path) as image:
            view = image if back else image.crop((54, 88, 666, 700))
            if view.size != (width, height):
                raise ValueError(path)
            panel.paste(view, (x, 52))
    draw.text((18, height + 79), label, font=font(20), anchor="lm", fill=OK if held else TEXT)
    draw.text((panel.width - 18, height + 79), stamp, font=font(19), anchor="rm", fill=MUTED)
    return panel


def held_frames(root, back):
    source = rows(root / "held.csv")
    for stop in TRIALS:
        data = [r for r in source if r["variant"] == "loose" and int(r["stop"]) == stop]
        frames = data[:26] + data[26:-1:3]
        if len(frames) != 87:
            raise ValueError("Incomplete trial")
        for frame, row in enumerate(frames):
            elapsed = float(row["offset"])
            label = "実測の動き" if elapsed < 0 else f"姿勢を固定　髪だけを更新　+{elapsed:.2f} 秒"
            stamp = f"区間 2　{float(row['stamp']):.3f} 秒"
            paths = [root / ("rear" if back else "frames") / f"{mode}-{stop}-{frame:03d}.jpg" for mode in MODES]
            yield pair(paths, back, label, stamp, elapsed >= 0), f"{stop}-{frame:03d}" if frame in (26, 32, 42, 86) else None


def recorded_frames(root, back):
    clips = rows(root / "clips.csv")
    for seg, start, end in HAIR_CLIPS:
        selected = [r for r in clips if int(r["segment"]) == seg and start <= float(r["time"]) < end]
        if len(selected) != round((end - start) * FPS):
            raise ValueError("Incomplete time series")
        for r in selected:
            key = f"{seg}-{int(r['index']):04d}"
            paths = [folder / (f"rear/{label}-{key}.jpg" if back else f"frames/{key}.jpg")
                     for folder, label in zip((BASE, root), MODES, strict=True)]
            stamp = f"区間 {seg}　{float(r['sample']):.3f} 秒"
            yield pair(paths, back, "実測の動き　" + NAMES[seg], stamp), key if key in (
                "2-0390", "2-0386", "5-0362", "7-0998") else None


def encode(hold, back):
    root = OUTPUT.parent / ("pendulum-hold" if hold else "dynamics-pendulum")
    target = root / "review"
    target.mkdir(exist_ok=True)
    name = "rear" if back else "front"
    frames = held_frames(root, back) if hold else recorded_frames(root, back)
    dims = "984x668" if back else "1248x720"
    args = ["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
            "-s", dims, "-framerate", str(FPS), "-i", "-", "-an", "-c:v", "libx264",
            "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", "-threads", "2",
            "-movflags", "+faststart", str(target / f"{name}.mp4")]
    with subprocess.Popen(args, stdin=subprocess.PIPE, creationflags=subprocess.CREATE_NO_WINDOW) as encoder:
        for n, (panel, key) in enumerate(frames, 1):
            if key:
                panel.save(target / f"{name}-{key}.jpg", quality=97)
            encoder.stdin.write(panel.tobytes())
    if encoder.returncode:
        raise RuntimeError("Encoding failed")
    print(target, name, n, n / FPS, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--hold", action="store_true")
    options = parser.parse_args()
    for back in (False, True):
        encode(options.hold, back)
