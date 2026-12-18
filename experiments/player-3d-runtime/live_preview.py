"""Silent, real-time W3 excerpts for the W4 preview. No live input or sender."""
import csv
import subprocess

from PIL import Image
from motion import HERE, FPS


def preview():
    source = HERE / "local/dynamics"
    output = HERE / "local/live-preview.mp4"
    with (source / "clips.csv").open() as stream:
        records = list(csv.DictReader(stream))
    shots = []
    for segment, start, stop in [(7, 16.4, 21.9), (6, 1.2, 5.8), (2, 3, 6.5), (5, .4, 4.4)]:
        clip = [source / "frames" / f'{segment}-{int(r["index"]):04}.jpg' for r in records
                if int(r["segment"]) == segment and start <= float(r["time"]) < stop]
        if len(clip) != round((stop - start) * FPS):
            raise RuntimeError(f"Incomplete segment {segment}")
        shots += clip
    args = ["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
            "-s", "720x840", "-framerate", str(FPS), "-i", "-", "-an", "-c:v", "libx264",
            "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", "-threads", "2",
            "-movflags", "+faststart", str(output)]
    with subprocess.Popen(args, stdin=subprocess.PIPE, creationflags=subprocess.CREATE_NO_WINDOW) as encoder:
        for path in shots:
            with Image.open(path) as image:
                encoder.stdin.write(image.convert("RGB").tobytes())
    if encoder.returncode:
        raise RuntimeError("Preview encoding failed")
    print(output, len(shots), len(shots) / FPS)


if __name__ == "__main__":
    preview()
