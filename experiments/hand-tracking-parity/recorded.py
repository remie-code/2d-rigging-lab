"""Read selected clips locally, validate all input bytes and pin or check a private ledger."""
from base64 import b64decode, b64encode
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys

from timeline import Frame, draws, integer, require

HERE = Path(__file__).resolve().parent
EXPERIMENT = HERE.parents[2] / "hand-tracking"
REVISION = "4f3990d4878dd3a3721faf06560ed1730547f8ef"


def adapters():
    require(sys.platform == "win32" and sys.dont_write_bytecode)
    git = ["git", "-C", str(EXPERIMENT)]
    require(subprocess.check_output(git + ["rev-parse", "HEAD"]).decode().strip() == REVISION)
    require(not subprocess.check_output(git + ["status", "--porcelain", "--untracked-files=all",
                                               "--", "experiments/player-hand-tracking"]))
    root = EXPERIMENT / "experiments" / "player-hand-tracking"
    sys.path[:0] = [str(root / d) for d in ("comparison", "tracking")]
    import recordings
    import replay
    require(recordings.CAPTURES == replay.CAPTURES)
    return recordings, replay


def check_manifest(meta, segment, summary):
    quality = meta["quality"]
    require(meta["segment"] == segment and meta["placement"] == "front_high" and meta["synthetic"] is False)
    require(quality == summary["quality"] and (quality["ok"] is True or
            (quality["ok"] is False and quality.get("udp_delay_warning") is True)))
    require(integer(meta["duration_us"], 1) and integer(meta["received"]["udp"], 1))
    require(integer(summary["count"], 1) and meta["received"]["video"] == summary["count"])
    require(all(integer(meta[k], 1, 4096) for k in ("width", "height"))
            and meta["width"] * meta["height"] <= 4096 * 2160)


def packets(rows, duration, count):
    previous = 0
    require(len(rows) == count)
    for seq, row in enumerate(rows):
        require(integer(row["seq"]) and row["seq"] == seq and integer(row["t_us"], previous, duration))
        data = row["raw_b64"]
        require(type(data) is str and 0 < len(data) <= 5464)
        raw = b64decode(data, validate=True)
        require(0 < len(raw) <= 4096 and b64encode(raw).decode("ascii") == data)
        previous = row["t_us"]
        yield dict(type="face", seq=seq, t_us=previous, raw_b64=data)


def scan(rec, replay, segment, selection, consume=None, face_packets=None):
    source, summary = selection
    meta, index = replay.load_index(source)
    check_manifest(meta, segment, summary)
    folder = rec.CAPTURES / source
    duration = meta["duration_us"]
    raw = rec.read(folder / "udp.jsonl")
    faces = list(packets([json.loads(line) for line in raw.splitlines()], duration, meta["received"]["udp"]))
    if face_packets is not None:
        face_packets.extend(faces)
    digest = sha256()

    def video():
        for seq, stamp, rgb in replay.frames(source):
            require((seq, stamp) == index[seq] and rgb.shape == (meta["height"], meta["width"], 3))
            frame = Frame(seq, stamp, meta["width"], meta["height"], rgb.tobytes())
            digest.update(frame.header())
            digest.update(frame.rgb)
            if consume is not None:
                consume(frame, rgb)
            yield frame

    # Check only packet envelopes here. The W2 liveInput adapter supplies actual tracked/pose.
    markers = (dict(type="face", seq=p["seq"], t_us=p["t_us"], tracked=False, pose=None) for p in faces)
    video_count = 0
    for row in draws(duration, video(), markers, lambda item: item.seq):
        video_count += len(row["observations"])
    require(video_count == len(index) and row["face"]["seq"] == len(faces) - 1)
    return dict(source=source, durationUs=duration, width=meta["width"], height=meta["height"],
                firstUs=index[0][1], lastUs=index[-1][1], video=video_count, faces=len(faces),
                drawCount=row["frame"] + 1, rgbStreamSha256=digest.hexdigest(),
                udpSha256=sha256(raw).hexdigest(), manifestSha256=sha256(rec.read(folder / "manifest.json")).hexdigest())


def run(mode):
    require(mode in ("pin", "check"))
    rec, replay = adapters()
    with rec.protected_root(False):
        catalog = rec.catalog()
        require(set(catalog) == set(replay.SEGMENTS))
        entries = {name: scan(rec, replay, name, catalog[name]) for name in replay.SEGMENTS}
    ledger = json.dumps(dict(version=1, experiment=REVISION, clips=entries), sort_keys=True,
                        separators=(",", ":"), allow_nan=False).encode("ascii")
    subprocess.run(["pwsh.exe",
                    "-NoProfile", "-NonInteractive", "-File", str(HERE / "ledger.ps1"), mode],
                   input=ledger, capture_output=True, check=True, timeout=30)


if __name__ == "__main__":
    try:
        run(sys.argv[1])
    except Exception as error:
        # Suppress clip IDs, file names, JSON fragments and packet contents.
        print("Private input verification failed:", type(error).__name__)
        raise SystemExit(1)
    print("All eight selected segments validated.")
