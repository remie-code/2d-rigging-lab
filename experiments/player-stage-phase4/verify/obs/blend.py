"""Number-only diagnostics for straight-alpha Spout input and two OBS modes."""
import numpy as np

from compare import NATIVE, compare, summarize


def metrics(delta, mask):
    values = delta[mask]
    return {"pixels": int(values.size), "max": int(values.max(initial=0)),
            "mean": round(float(values.mean()), 5) if values.size else None,
            "over2": int((values > 2).sum())}


def reference(raw):
    stats = summarize(raw, NATIVE)
    if not all(stats[key] for key in ("opaque", "transparent", "partial")):
        raise ValueError("No usable alpha reference")
    alpha = raw[:, :, 3]
    # Contour is the nonempty side of any four-neighbour step into transparent
    # space. Do not count the frame border as transparent by assumption.
    zero = alpha == 0
    contour = np.zeros_like(zero)
    contour[1:] |= zero[:-1]
    contour[:-1] |= zero[1:]
    contour[:, 1:] |= zero[:, :-1]
    contour[:, :-1] |= zero[:, 1:]
    masks = {"transparent": zero, "opaque": alpha == 255,
             "partial": (alpha > 0) & (alpha < 255), "contour": contour & ~zero}
    rgb = raw[:, :, :3].astype(np.uint16)
    black = ((rgb * alpha[:, :, None] + 127) // 255).astype(np.int16)
    return stats, masks, {"black": black, "white": black + (255 - alpha[:, :, None])}


def differences(image, expected, masks, native, white):
    if image.shape != NATIVE or image.dtype != np.uint8:
        raise ValueError("Wrong readback format")
    delta = np.abs(image[:, :, :3] - expected).max(axis=2)
    from_native = native[:, :, :3].astype(np.int16)
    if white:
        from_native = np.minimum(from_native + (255 - native[:, :, 3:4]), 255)
    repeat = np.abs(image[:, :, :3] - from_native).max(axis=2)
    return {"alphaNot255": int((image[:, :, 3] != 255).sum()),
            "nativeCompositeOver1": int((repeat > 1).sum()),
            **{key: metrics(delta, mask) for key, mask in masks.items()}}


def analyze(raw, captures, scale):
    stats, masks, expected = reference(raw)
    result = {"straight": stats}
    for mode in (3, 4):
        images = captures[mode]
        # Mode 4 on transparent black must preserve straight RGBA verbatim.
        # Mode 3 should multiply RGB by alpha. Both must preserve the alpha.
        native = images["native"]
        scene = compare(native, images["placed"], scale)
        color = expected["black"] if mode == 3 else raw[:, :, :3].astype(np.int16)
        result[str(mode)] = {
            "nativeAlphaMismatch": int((native[:, :, 3] != raw[:, :, 3]).sum()),
            "nativeRGBMax": int(np.abs(color - native[:, :, :3]).max()),
            "placement": scene,
            **{key: differences(images[key], bg, masks, native, key == "white")
               for key, bg in expected.items()},
        }
    return result
