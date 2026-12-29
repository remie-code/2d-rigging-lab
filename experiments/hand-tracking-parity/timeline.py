"""Deterministic, device-free adapters for the two comparison renderers."""
from dataclasses import dataclass, field
import json
import math
import struct

HEADER = struct.Struct("<QQII")
MAX_SAFE = 2**53 - 1
MAX_RESPONSE = 16 * 1024


def require(condition):
    if not condition:
        raise ValueError("Invalid parity input")


def integer(value, minimum=0, maximum=MAX_SAFE):
    return type(value) is int and minimum <= value <= maximum


def unique(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs))
    return result


@dataclass(frozen=True)
class Frame:
    seq: int  # original, zero based
    t_us: int
    width: int
    height: int
    rgb: bytes = field(repr=False)

    def header(self):
        require(integer(self.seq, 0, MAX_SAFE - 1) and integer(self.t_us))
        require(all(integer(v, 1, 16384) for v in (self.width, self.height)))
        require(self.width * self.height <= 4096 * 2160 and type(self.rgb) is bytes
                and len(self.rgb) == 3 * self.width * self.height)
        return HEADER.pack(self.seq + 1, self.t_us, self.width, self.height)


def validate_side(side, stamp):
    require(isinstance(side, dict) and set(side) == {"held", "lastDetectedUs", "arm", "hand"})
    for name, size in (("arm", 3), ("hand", 21)):
        points = side[name]
        require(isinstance(points, list) and len(points) == size)
        for p in points:
            if p is None:
                continue
            require(isinstance(p, dict) and set(p) == {"x", "y", "score"})
            require(all(type(v) in (int, float) and abs(v) <= 1e6 and math.isfinite(v)
                        for v in p.values()) and p["score"] > 0)
    held, last = side["held"], side["lastDetectedUs"]
    require(type(held) is bool)
    if all(p is None for p in side["hand"]):
        require(not held and last is None)
    else:
        require(integer(last) and (last < stamp if held else last == stamp))


def observation(line, source):
    require(line.endswith(b"\n") and b"\n" not in line[:-1] and len(line) <= MAX_RESPONSE + 1)
    row = json.loads(line.decode("utf-8"), object_pairs_hook=unique)
    expected = dict(version=1, generation=1, seq=source.seq + 1, captureUs=source.t_us,
                    width=source.width, height=source.height)
    require(isinstance(row, dict) and row.keys() == expected.keys() | {"ageUs", "left", "right"})
    require(all(integer(row[k]) and row[k] == v for k, v in expected.items()) and integer(row["ageUs"]))
    for name in ("left", "right"):
        validate_side(row[name], source.t_us)
    return row


def exchange(source, writer, reader):
    """One child per trial. Caller closes stdin and checks EOF and exit status."""
    writer.write(source.header())
    writer.write(source.rgb)
    writer.flush()
    return observation(reader.readline(MAX_RESPONSE + 1), source)


def draw_times(duration_us):
    require(integer(duration_us, 1))
    index = 0
    while True:
        stamp = (index * 1_000_000 + 30) // 60
        yield index, stamp
        if stamp >= duration_us:
            return
        index += 1


def draws(duration_us, frames, faces, infer, mirror=False):
    """Feed all observations in source order. No wall time, interpolation or latest-only dropping."""
    require(integer(duration_us, 1) and type(mirror) is bool)
    frames, faces = iter(frames), iter(faces)
    video, face = next(frames, None), next(faces, None)
    require(isinstance(video, Frame))
    size = video.width, video.height
    video_seq = face_seq = 0
    last_video = last_face = -1
    current = None
    for index, stamp in draw_times(duration_us):
        updates = []
        while video is not None and video.t_us <= stamp:
            require(integer(video.seq) and video.seq == video_seq and integer(video.t_us, last_video + 1, duration_us))
            require((video.width, video.height) == size)
            video.header()
            updates.append(dict(observation=infer(video), motionMirror=mirror))
            video_seq += 1
            last_video = video.t_us
            video = next(frames, None)
        while face is not None and face["t_us"] <= stamp:
            require(integer(face["seq"]) and face["seq"] == face_seq and integer(face["t_us"], last_face, duration_us))
            require(face["type"] == "face" and type(face["tracked"]) is bool and
                    (isinstance(face["pose"], dict) if face["tracked"] else face["pose"] is None))
            current = face
            face_seq += 1
            last_face = face["t_us"]
            face = next(faces, None)
        if stamp >= duration_us:
            require(video is None and face is None)
        yield dict(frame=index, tUs=stamp, observations=updates, face=current)
