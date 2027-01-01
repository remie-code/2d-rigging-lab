"""Build the W4 silent comparisons from local game replays and captured performances."""

import argparse
import json
from pathlib import Path
import re
import subprocess

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[3]
REPLAYS = REPO / "tmp/visual-intuition/apps/soul/experiments/visual-intuition/tmp"
NEUTRAL = REPO / "apps/runtime-player/assets/stage3d-motions/neutral"
GAMES = [
    ("arknights", 24, "アークナイツ", "顎に手を添える", -29, 45),
    ("elden", 94, "エルデンリング", "身を乗り出す", 0, 74),
    ("endfield", 198, "エンドフィールド", "腕を下ろす", 0, 74),
]
VIEWS = {"p": (656, 800), "s": (800, 800), "2d": (624, 660)}
GAME_W, GAME_H, BAND = 960, 540, 60
MOVIES = {f"game-{i}-{view}": (i, view) for i in range(3) for view in VIEWS}
MOVIES["continuous"] = (None, None)
SHORT_NAMES = {
    "cinema-rest": "腕を下ろす", "partner-closer": "相方に寄る", "viewers-poise": "コメントを見て落ち着く",
    "sit-tall": "背筋を伸ばす", "screen-return": "画面に戻る", "follow-line": "行を追う",
    "near-focus": "手前に目を移す", "long-exhale": "長く息を吐く", "look-up": "ふと見上げる",
}


def check(path, width, height, frames):
    metadata = subprocess.check_output(["ffprobe", "-v", "error", "-of", "json", "-show_streams", path])
    stream, = json.loads(metadata)["streams"]
    if (stream["codec_name"] != "h264" or (stream["width"], stream["height"]) != (width, height)
            or stream["avg_frame_rate"] != "30/1" or int(stream["nb_frames"]) != frames
            or abs(float(stream["duration"]) - frames / 30) > .001):
        raise ValueError(f"Expected one silent {width}×{height}, 30 fps, {frames} frame movie: {path}")


def images(path, view, count):
    expected = {f"{n:04}{view}.jpg" for n in range(count)}
    actual = {p.name for p in path.glob(f"*{view}.jpg")}
    if not (path / "done").is_file() or expected != actual:
        raise ValueError(f"Check done marker and sequence at {path}: {sorted(expected ^ actual)[:5]}")
    return ["-threads", "1", "-framerate", "30", "-start_number", "0", "-i", path / f"%04d{view}.jpg"]


def label(name, x, product=False):
    color = "0x8de6cf" if product else "0xf2efff"
    return (f",drawtext=fontfile='C\\:/Windows/Fonts/meiryob.ttc':text='{name}':"
            f"fontsize=28:fontcolor={color}:x={x}-tw/2:y={BAND//2}-th/2")


def encode(work, replays, key, chin_variant="product"):
    game, view = MOVIES[key]
    cmd = ["ffmpeg", "-v", "error", "-xerror", "-y", "-filter_complex_threads", "2"]
    convert = "in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p,setsar=1"
    frames = work / "frames"
    if game is None:
        cmd += images(frames / "continuous/product", "p", 5400)
        filters = f"[0:v]scale={convert}"
    else:
        name, offset, *_ = GAMES[game]
        w, h = VIEWS[view]
        cmd += ["-ss", str(offset), "-t", "25", "-threads", "1", "-i", replays / name / "replay.mp4"]
        # Use the same game-only rectangle and offsets as gaze/mux.py. Repeat each 10 Hz sample 3 times.
        filters = (f"[0:v]crop=712:400:124:12,fps=30,scale={GAME_W}:{GAME_H}:{convert},"
                   f"pad=iw:{h}:0:(oh-ih)/2:0x1e1e2a[game];")
        if view == "2d":
            pair = work / "inputs" / f"2d-{game}.mp4"
            check(pair, 2 * w, h, 750)
            cmd += ["-threads", "1", "-i", pair]
            filters += "[1:v]scale=out_range=tv:out_color_matrix=bt709,format=yuv420p,setsar=1[pair];"
            left, right = "2D　視線連動 OFF", "2D　視線連動 ON"
        else:
            for variant in ("legacy", chin_variant if game == 0 else "product"):
                cmd += images(frames / f"game-{game}" / variant, view, 750)
            filters += f"[1:v][2:v]hstack,scale={convert}[pair];"
            left, right = "3D　旧映画館版", "3D　製品版"
        filters += f"[game][pair]hstack=shortest=1,pad=iw:ih+{BAND}:0:{BAND}:0x262535"
        for x in (GAME_W, GAME_W + w):
            filters += f",drawbox=x={x-1}:y=0:w=2:h=ih:color=0x656479:t=fill"
        filters += label("ゲーム画面", GAME_W // 2) + label(left, GAME_W + w // 2)
        filters += label(right, GAME_W + w * 3 // 2, True)
    tmp = work / "encode" / f"{key}.mp4"
    print(f"Encoding {key}", flush=True)
    subprocess.run(cmd + ["-filter_complex", filters + "[out]", "-map", "[out]", "-an",
                          "-c:v", "libx264", "-colorspace", "bt709", "-threads", "4",
                          "-preset", "veryfast", "-crf", "15", "-g", "15", "-movflags", "+faststart", tmp],
                   check=True)
    check(tmp, *((720, 864, 5400) if game is None else (GAME_W + 2 * w, h + BAND, 750)))
    tmp.replace(work / "review" / tmp.name)


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def marks(inputs, game):
    result = []
    for command in read_json(inputs / f"gaze-{game}.json"):
        if command["op"] == "set":
            xy = [command["x"], command["y"]]
            if not result or result[-1][1:] != xy:
                result.append([round(command["timeMs"] * .03), *xy])
    if len(result) != (11, 19, 9)[game]:
        raise ValueError(f"Unexpected number of changes for game {game}")
    return result


def timeline(inputs):
    motion = read_json(inputs / "continuous.json")
    contexts = read_json(inputs / "continuous-context.json")
    if len(motion) != 5400 or len(contexts) != 5400:
        raise ValueError("Need 5400 input and context samples")
    labels = {row["id"]: row["description"] for row in map(read_json, NEUTRAL.glob("*.json"))}
    attention = dict(game="ゲーム", partner="相方", viewers="視聴者", none="指定なし")
    focus = dict(focused="集中", normal="通常", relaxed="リラックス")
    participation = dict(listening="聞き手", speaking="話し手", neither="待機")
    result = []
    for frame, (command, ctx) in enumerate(zip(motion, contexts)):
        active = command["neutral"] or {}
        pose, gesture = active.get("poseId"), active.get("gestureId")
        context = [attention[ctx["attention"]], focus[ctx["focus"]], participation[ctx["participation"]]]
        state = [context, labels[pose] if pose else "基本姿勢", labels[gesture] if gesture else "なし",
                 SHORT_NAMES.get(pose), SHORT_NAMES.get(gesture)]
        if not result or result[-1][1:] != state:
            result.append([frame, *state])
    return result


def publish(work, preview):
    inputs, dest = work / "inputs", work / "review"
    scenes = {}
    for key, (game, view) in MOVIES.items():
        path = dest / f"{key}.mp4"
        if preview and not path.exists():
            continue
        if game is None:
            check(path, 720, 864, 5400)
            scenes[key] = dict(title="3D　3分間の連続待機", frames=5400, timeline=timeline(inputs))
        else:
            w, h = VIEWS[view]
            check(path, GAME_W + 2 * w, h + BAND, 750)
            _, _, title, pose, front, side = GAMES[game]
            scene = scenes.setdefault(f"game-{game}", dict(
                title=title, pose=pose, front=front, side=side, frames=750, marks=marks(inputs, game), views={}))
            scene["views"][view] = [2 * w, h]
    if not scenes:
        raise ValueError("No completed movies")
    data = dict(scenes=scenes, gameW=GAME_W, gameH=GAME_H, band=BAND)
    template = (HERE / "index.html").read_text(encoding="utf8")
    page = dest / "index.html"
    page.write_text(template.replace("/*DATA*/", json.dumps(data, ensure_ascii=False).replace("<", "\\u003c")),
                    encoding="utf8")
    print(page.resolve())


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("work", type=Path)
    p.add_argument("--replays", type=Path, default=REPLAYS)
    p.add_argument("--movie", choices=MOVIES, action="append", help="Encode only selected movies")
    p.add_argument("--chin-variant", default="product",
                   help="Product capture folder inside frames/game-0/ (product or chin-*)")
    p.add_argument("--page-only", action="store_true")
    p.add_argument("--preview", action="store_true", help="Allow missing movies during capture")
    args = p.parse_args()
    if args.chin_variant != "product" and not re.fullmatch(r"chin-[a-zA-Z0-9_-]+", args.chin_variant):
        p.error("Use the chin-* directory name inside frames/game-0/")
    for folder in ("encode", "review"):
        (args.work / folder).mkdir(parents=True, exist_ok=True)
    if not args.page_only:
        for key in args.movie or MOVIES:
            encode(args.work, args.replays, key, args.chin_variant)
    publish(args.work, args.preview)


if __name__ == "__main__":
    main()
