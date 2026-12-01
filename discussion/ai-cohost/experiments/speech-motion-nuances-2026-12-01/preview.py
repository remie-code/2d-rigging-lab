"""Compare candidate performances against the registered clips at their native speed."""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import subprocess

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
OUT = ROOT / "tmp/speech-motion" / HERE.name
ASSETS = ROOT / "apps/runtime-player/assets/speech-motions"
RENDER = HERE.parent / "game-curiosity-astra-62/render.mjs"
FPS = 20
STUDIES = json.loads((HERE / "studies.json").read_bytes())
WIDTH, HEIGHT = 444, 384
FONT = "C:/Windows/Fonts/meiryo.ttc"
TITLE = ImageFont.truetype(FONT, 23)
TEXT = ImageFont.truetype(FONT, 17)
BG, INK = "#f0edef", "#312f3b"


def render(item):
    key, clip = item
    folder = OUT / key
    folder.mkdir(parents=True, exist_ok=True)
    count = (clip["durationMs"] + 450) * FPS // 1000 + 1
    inputs = {"clips": {"frames": clip}, "mouth": [0] * count, "speech-end": clip["durationMs"]}
    for filename, data in inputs.items():
        (folder / (filename + ".json")).write_text(json.dumps(data), encoding="utf8")
    subprocess.run(["node", "--experimental-transform-types", "--no-warnings", "--import",
                    "./apps/authoring-host/register-workspace-source-resolver.mjs", RENDER, folder],
                   cwd=ROOT, check=True)
    return key, count


def draw_center(draw, x, y, value, font):
    draw.text((x, y), value, font=font, anchor="mm", fill=INK)


def compare(group, studies, counts):
    # Same fixed crop in every cell. Each column shares its target and starts on the same frame.
    size = (WIDTH * 3, 2 * HEIGHT + 128)
    layout = Image.new("RGB", size, BG)
    draw = ImageDraw.Draw(layout)
    keys = []
    for col, study in enumerate(studies):
        x = WIDTH * (col + .5)
        keys.append((study["id"], "ref-" + study["baseline"]))
        draw_center(draw, x, 22, "試作　" + study["label"], TITLE)
        draw_center(draw, x, 52, study["line"], TEXT)
        target = "相方" if study["target"] == "partner" else "ゲーム画面"
        baseline = {"01-soft": "柔らかく微笑む", "game-fond": "ふっとほころぶ",
                    "surprise-notice-v1": "軽く驚いて気づく", "game-curiosity-v1": "少し寄って見る"}
        caption = study.get("comparisonLabel") or f"制作時の登録版　{baseline[study['baseline']]}  ·  {target}"
        draw_center(draw, x, HEIGHT + 98, caption, TEXT)
    path = OUT / (group + ".mp4")
    cmd = ["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s",
           f"{size[0]}x{size[1]}", "-r", str(FPS), "-i", "-", "-c:v", "libx264", "-threads", "3",
           "-pix_fmt", "yuv420p", "-crf", "18", "-movflags", "+faststart", str(path)]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as enc:
        for i in range(max(counts[k] for pair in keys for k in pair)):
            panel = layout.copy()
            tiles = {}
            for col, pair in enumerate(keys):
                for row, key in enumerate(pair):
                    if key not in tiles:
                        frame = OUT / key / "frames" / f"{min(i, counts[key]-1):03}.png"
                        with Image.open(frame) as im:
                            tiles[key] = im.convert("RGBA").crop((62, 12, 562, 512)).resize(
                                (HEIGHT, HEIGHT), Image.Resampling.LANCZOS)
                    tile = tiles[key]
                    panel.paste(tile, (col * WIDTH + (WIDTH-HEIGHT)//2, (70, HEIGHT+124)[row]), tile)
            enc.stdin.write(panel.tobytes())
            if i == 28:
                panel.resize((888, 598)).save(OUT / (group + "-check.jpg"))
        enc.stdin.close()
        if enc.wait():
            raise RuntimeError(path)


if __name__ == "__main__":
    clips = {study["id"]: study["clip"] for study in STUDIES}
    for study in STUDIES:
        path = (ASSETS / (study["asset"] + ".json")).relative_to(ROOT).as_posix()
        asset = json.loads(subprocess.check_output(["git", "show", "98228481:" + path], cwd=ROOT))
        clips["ref-" + study["baseline"]] = asset["clips"][study["baseline"]]
    with ThreadPoolExecutor(max_workers=4) as workers:
        counts = dict(workers.map(render, clips.items()))
    for group in ["smile", "notice", "interest"]:
        compare(group, [s for s in STUDIES if s["id"].startswith(group + "-")], counts)
