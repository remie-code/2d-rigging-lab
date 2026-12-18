"""CPU-only comparison of two transparent premultiplied RGBA8 readbacks."""
import numpy as np


NATIVE = (1280, 1080, 4)
CANVAS = (1080, 1920, 4)
LEFT, TOP = 18, 143
WIDTH, HEIGHT = 546, 647


def summarize(frame, shape):
    if not isinstance(frame, np.ndarray) or frame.dtype != np.uint8 or frame.shape != shape:
        raise ValueError("Expected a full RGBA8 readback")
    alpha = frame[:, :, 3]
    mask = alpha > 0
    xs = np.flatnonzero(mask.any(axis=0))
    ys = np.flatnonzero(mask.any(axis=1))
    bbox = [int(xs[0]), int(ys[0]), int(xs[-1] + 1), int(ys[-1] + 1)] if xs.size else None
    transparent = int(np.count_nonzero(~mask))
    opaque = int(np.count_nonzero(alpha == 255))
    return {
        "bboxLTRB": bbox,
        "touchLTRB": [bool(side.any()) for side in (mask[:, 0], mask[0], mask[:, -1], mask[-1])],
        "transparent": transparent, "opaque": opaque, "partial": alpha.size - transparent - opaque,
        "rgbAboveAlpha": int(np.count_nonzero(frame[:, :, :3].max(axis=2) > alpha)),
    }


def _axis(length, scale):
    # Destination pixel centres mapped to source texel indices.
    pos = (np.arange(length) + 0.5) / scale - 0.5
    index = np.floor(pos).astype(int)
    return index, pos - index


def compare(native, placed, scale=(0.505556, 0.505729)):
    """Compare the same frozen frame at native size and at the Wave 0 scene 2 placement."""
    source = summarize(native, NATIVE)
    scene = summarize(placed, CANVAS)
    sx, sy = scale
    if (round(sx, 6), round(sy, 6)) != (0.505556, 0.505729):
        raise ValueError("Recheck scene placement")
    x, u = _axis(WIDTH, sx)
    y, v = _axis(HEIGHT, sy)
    u = u[None, :, None]
    v = v[:, None, None]
    y = y[:, None]
    upper = native[y, x] * (1 - u) + native[y, x + 1] * u
    lower = native[y + 1, x] * (1 - u) + native[y + 1, x + 1] * u
    expected = np.rint(upper * (1 - v) + lower * v).astype(np.uint8)
    actual = placed[TOP:TOP + HEIGHT, LEFT:LEFT + WIDTH]
    delta = np.abs(actual.astype(np.int16) - expected)
    outside = int(np.count_nonzero(placed.any(axis=2)) - np.count_nonzero(actual.any(axis=2)))
    return {
        "native": source, "placed": scene,
        "outsideNonzero": outside,
        "maxAlpha": int(delta[:, :, 3].max()), "maxRGB": int(delta[:, :, :3].max()),
        "over2": int(np.count_nonzero(delta.max(axis=2) > 2)),
    }
