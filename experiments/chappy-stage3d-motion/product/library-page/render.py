"""Encode W5 camera pairs and build the standalone speech performance review."""

import argparse
import json
from pathlib import Path
import subprocess

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parents[1]
FPS = 40
BAND = 60
VIEWS = {"p": (832, 880), "s": (832, 880), "f": (576, 1008)}
# W3 adopted these five transition performances in place of their old speech scores.
TRANSITIONS = {10: (320, "振り向き B"), 11: (320, "前傾 B"), 19: (400, "笑い E3"),
               34: (320, "驚き C"), 45: (320, "考え込み D")}

# A representative zero-based pose for each paired frame and the player's jump button.
POINTS = [
    (79, "首の傾き"), (64, "前傾"), (92, "顔の向き"), (101, "聞き返す"),
    (85, "口元"), (47, "肩の落ち方"), (118, "閉じ目"), (60, "肘と肩"),
    (111, "首の傾き"), (128, "振り向き"), (150, "前傾"), (37, "相づち"),
    (163, "目線と頭"), (171, "のぞき込み"), (75, "視線移動"), (214, "振り返り"),
    (22, "振り向き"), (81, "肩と肘"), (112, "笑いの揺れ"), (130, "笑いの揺れ"),
    (106, "目元と口元"), (17, "腕の弾み"), (83, "顔の傾き"), (113, "顎の高さ"),
    (150, "閉じ目"), (82, "首の傾き"), (101, "笑み"), (114, "目元"),
    (55, "顔の向き"), (67, "前傾"), (18, "肩と腕"), (72, "笑み"),
    (78, "相方を見る"), (79, "反動"), (23, "目の開き"), (46, "目線と顔"),
    (46, "のぞき込み"), (17, "驚き"), (40, "目の開き"), (58, "顔の向き"),
    (57, "目元と口元"), (141, "うなずき"), (66, "相方を見る"), (74, "首の傾き"),
    (144, "顎と指先"), (99, "傾きと腕"), (132, "横目"), (134, "うなずき"),
    (148, "肩と背中"), (189, "笑い"), (102, "口角"), (88, "目元"),
]


def catalog():
    rows = json.loads((SOURCE / "catalog/takes.json").read_text(encoding="utf8"))
    timing = json.loads((SOURCE / "suite/timing.json").read_text(encoding="utf8"))
    items = []
    for number, (row, take, point) in enumerate(zip(rows, timing, POINTS, strict=True), 1):
        count, source = TRANSITIONS.get(number, (row["frames"], None))
        if number != row["id"] or number != take["id"] or not (0 < point[0] < count):
            raise ValueError(f"Review number or frame mismatch at {number}")
        items.append(dict(id=f"{number:02}", title=take["title"], group=take["group"],
                          frames=count, source=source, point=point, targets=row["targets"],
                          clipId=row["clipId"], performanceId=row["performanceId"]))
    if (len(items) != 52 or len({i["clipId"] for i in items}) != 52
            or len({i["performanceId"] for i in items}) != 44
            or len({(i["performanceId"], t) for i in items for t in i["targets"]}) != 63
            or sum(len(i["targets"]) for i in items) != 63):
        raise ValueError("Expected 44 performances, 52 clips, 63 attention mappings")
    return items


def check(path, item, view):
    metadata = subprocess.check_output(["ffprobe", "-v", "error", "-show_streams", "-of", "json", path])
    stream, = json.loads(metadata)["streams"]
    w, h = VIEWS[view]
    if (stream["codec_name"] != "h264" or stream["pix_fmt"] != "yuv420p"
            or (stream["width"], stream["height"]) != (2 * w, h + BAND)
            or stream["avg_frame_rate"] != f"{FPS}/1" or int(stream["nb_frames"]) != item["frames"]
            or abs(float(stream["duration"]) - item["frames"] / FPS) > .001):
        raise ValueError(f"Unexpected stream for {path}")


def encode(work, item, view):
    name = item["id"] + "-" + view + ".mp4"
    tmp = work / "encode" / name
    cmd = ["ffmpeg", "-y", "-v", "error", "-xerror", "-filter_complex_threads", "2"]
    for variant in ("legacy", "product"):
        path = work / "frames" / item["id"] / variant
        expected = {f"{i:03}{view}.jpg" for i in range(item["frames"])}
        actual = {file.name for file in path.glob(f"*{view}.jpg")}
        if not (path / "done").is_file() or actual != expected:
            raise ValueError(f"Check done marker and images at {path}: {sorted(actual ^ expected)[:5]}")
        cmd += ["-threads", "1", "-framerate", str(FPS), "-start_number", "0", "-i", path / f"%03d{view}.jpg"]
    w, _ = VIEWS[view]
    filters = (f"hstack,pad=iw:ih+{BAND}:0:{BAND}:color=0x262535,"
               f"drawbox=x={w-1}:y=0:w=2:h=ih:color=0x656479:t=fill")
    old = "旧移行試作" if item["source"] else "旧発話試作"
    for x, label, color in [(w // 2, old, "0xf2efff"), (3 * w // 2, "製品版", "0x8de6cf")]:
        filters += (f",drawtext=fontfile='C\\:/Windows/Fonts/meiryob.ttc':text='{label}':"
                    f"fontsize=29:fontcolor={color}:x={x}-tw/2:y={BAND//2}-th/2")
    filters += ",scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p"
    print("Encoding", name, flush=True)
    subprocess.run(cmd + ["-filter_complex", filters, "-an", "-c:v", "libx264", "-threads", "4",
                          "-colorspace", "bt709", "-preset", "veryfast", "-crf", "15", "-g", "20",
                          "-movflags", "+faststart", tmp], check=True)
    check(tmp, item, view)
    tmp.replace(work / "review" / name)


def publish(work, items):
    if not items:
        raise ValueError("No complete three-view captures")
    data = dict(items=items, views=VIEWS, band=BAND, fps=FPS)
    template = (HERE / "index.html").read_text(encoding="utf8")
    page = work / "review/index.html"
    page.write_text(template.replace("/*DATA*/", json.dumps(data, ensure_ascii=False).replace("<", "\\u003c")),
                    encoding="utf8")
    print(f"{len(items)} clips, {sum(len(i['targets']) for i in items)} mappings: {page.resolve()}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("work", type=Path)
    parser.add_argument("--take", type=int, choices=range(1, 53), action="append", help="Re-encode selected numbers")
    parser.add_argument("--page-only", action="store_true", help="Check existing MP4s and regenerate HTML")
    parser.add_argument("--preview", action="store_true", help="Allow missing videos while capturing")
    args = parser.parse_args()
    for directory in ("review", "encode"):
        (args.work / directory).mkdir(parents=True, exist_ok=True)
    complete = []
    for item in catalog():
        build = not args.page_only and (not args.take or int(item["id"]) in args.take)
        paths = {v: args.work / "review" / f"{item['id']}-{v}.mp4" for v in VIEWS}
        if build:
            for v in VIEWS:
                encode(args.work, item, v)
        elif args.preview and not all(p.is_file() for p in paths.values()):
            continue
        else:
            for v, path in paths.items():
                check(path, item, v)
        complete.append(item)
    publish(args.work, complete)


if __name__ == "__main__":
    main()
