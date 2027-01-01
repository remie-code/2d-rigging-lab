"""Build the W3 local review from matching Unity captures. Run outside Unity."""

import argparse
import json
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
VIEWS = {"p": (720, 864), "s": (720, 864), "f": (576, 1008)}
BAND = 64
FPS = 30

# Zero-based frame numbers, including the first frame of each interruption.
SCENES = {
    "think-e3": dict(
        title="考え込み → 笑い E3", frames=360,
        hint="顎に残る指先と腕の下ろし方を見比べます。全身では、笑ったあとの腰の傾きに注目してください。",
        points=[(108, "引き継ぎ"), (122, "笑い始め"), (157, "手を下ろす"), (230, "余韻")]),
    "turn-think": dict(
        title="振り向き → 考え込み", frames=360,
        hint="相方に目を向けてから胸が回るまでの間と、体重を移して右手を顎に添える動きを見比べます。",
        points=[(60, "振り向き"), (108, "引き継ぎ"), (147, "右肘"), (174, "指先")]),
    "lean-startle": dict(
        title="前傾 → 驚き", frames=360,
        hint="前傾からの反動を側面で、膝の沈みと足の接地を全身で確認します。正面では目と口の開きに注目してください。",
        points=[(95, "前傾"), (108, "引き継ぎ"), (122, "目と口"), (142, "反動")]),
    "wry": dict(
        title="苦笑い", frames=219,
        hint="首を横に振り、相手に目をやる間の眉と口角を見比べます。発話試作47の動きを両版とも30 fpsで収録しました。",
        points=[(28, "閉じ目"), (52, "首振り"), (99, "横目"), (132, "ため息")]),
    "rise-e3": dict(
        title="手を上げる途中 → 笑い", frames=330,
        hint="顎に手が届く前に笑いへ移ります。右腕が急に伸びたり、手が顔に引き寄せられたりしないかを見比べます。",
        points=[(66, "割り込み"), (80, "指先"), (103, "右肘"), (139, "腕の軌道")]),
    "release-e3": dict(
        title="手を下ろす途中 → 笑い", frames=420,
        hint="手が顎を離れたあとで笑いへ移ります。手首の向きと、腕が下りる軌道を見比べます。",
        points=[(161, "顎から離す"), (181, "割り込み"), (195, "手首"), (224, "腕の軌道")]),
    "third": dict(
        title="考え込み → 笑い → 驚き", frames=360,
        hint="指先を顎から離す途中で笑いを遮ります。手が跳ねないか、驚いた表情へどう移るかを見比べます。",
        points=[(108, "笑いへ"), (149, "直前"), (150, "驚きへ"), (164, "目と口")]),
}


def variants(scene):
    labels = {"common": "旧試作  47" if scene == "wry" else "旧共通版", "product": "製品版"}
    if scene == "think-e3":
        return {"individual": "旧個別版  C", **labels}
    return labels


def check_movie(path, width, height, frames):
    result = subprocess.check_output(["ffprobe", "-v", "error", "-of", "json", "-show_streams", path])
    stream, = json.loads(result)["streams"]  # Silent, one video stream.
    if (stream["codec_name"] != "h264" or stream["pix_fmt"] != "yuv420p"
            or (stream["width"], stream["height"]) != (width, height)
            or stream["avg_frame_rate"] != f"{FPS}/1" or int(stream["nb_frames"]) != frames
            or abs(float(stream["duration"]) - frames / FPS) > .001):
        raise ValueError(f"Unexpected movie format: {path}\n{stream}")


def encode(root, scene, view, page_only):
    labels = variants(scene)
    frames = SCENES[scene]["frames"]
    width, height = VIEWS[view]
    name = f"{scene}-{view}.mp4"
    dest = root / "review" / name
    if page_only:
        check_movie(dest, len(labels) * width, height + BAND, frames)
        return

    tmp = root / "encode" / name
    cmd = ["ffmpeg", "-v", "error", "-xerror", "-y", "-filter_complex_threads", "2"]
    filters = f"hstack=inputs={len(labels)},pad=iw:ih+{BAND}:0:{BAND}:color=0x262535"
    for i, (variant, label) in enumerate(labels.items()):
        source = root / "frames" / scene / variant
        expected = {f"{n:03}{view}.jpg" for n in range(frames)}
        actual = {p.name for p in source.glob(f"*{view}.jpg")}
        if not (source / "done").is_file() or expected != actual:
            raise ValueError(f"Check done marker and frame sequence: {source} {view}, "
                             f"missing/extra: {sorted(expected ^ actual)[:5]}")
        cmd += ["-threads", "1", "-framerate", str(FPS), "-start_number", "0",
                "-i", source / f"%03d{view}.jpg"]
        x = width * i
        if i:
            filters += f",drawbox=x={x - 1}:y=0:w=2:h=ih:color=0x686579:t=fill"
        color = "0x8de6cf" if variant == "product" else "0xf2efff"
        filters += (f",drawtext=fontfile='C\\:/Windows/Fonts/meiryob.ttc':text='{label}':"
                    f"fontsize=31:fontcolor={color}:x={x + width // 2}-tw/2:y={BAND // 2}-th/2")
    print(f"Encoding {name}", flush=True)
    filters += ",scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p"
    subprocess.run(cmd + ["-filter_complex", filters, "-an", "-c:v", "libx264", "-colorspace", "bt709",
                          "-threads", "4", "-preset", "veryfast", "-crf", "14", "-g", "15",
                          "-movflags", "+faststart", tmp], check=True)
    check_movie(tmp, len(labels) * width, height + BAND, frames)
    tmp.replace(dest)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path, help="Work directory containing frames/")
    parser.add_argument("--scene", choices=SCENES, action="append", help="Build a subset for preview")
    parser.add_argument("--page-only", action="store_true", help="Use existing checked MP4s")
    args = parser.parse_args()
    for folder in ["review", "encode"]:
        (args.root / folder).mkdir(parents=True, exist_ok=True)
    scenes = {}
    for scene in args.scene or SCENES:
        for view in VIEWS:
            encode(args.root, scene, view, args.page_only)
        scenes[scene] = dict(**SCENES[scene], labels=list(variants(scene).values()))
    template = (HERE / "index.html").read_text(encoding="utf8")
    page = args.root / "review" / "index.html"
    page.write_text(template.replace("/*SCENES*/", json.dumps(scenes, ensure_ascii=False)), encoding="utf8")
    print(page.resolve())


if __name__ == "__main__":
    main()
