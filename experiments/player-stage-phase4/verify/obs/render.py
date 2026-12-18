"""Offscreen readback only. The existing x64 OBS host loads DLLs on host() entry."""
import ctypes as c
from contextlib import contextmanager
from pathlib import Path
import sys

import numpy as np

from compare import CANVAS, LEFT, NATIVE, TOP

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "player-obs-spout"))
from obs_host import B, F, GS_RGBA, I, P, S, U, host, receiver, settings


def bind_draw(lib):
    for name, out, args in (
        ("obs_get_base_effect", P, [I]),
        ("gs_effect_get_param_by_name", P, [P, S]),
        ("gs_effect_set_texture", None, [P, P]),
        ("gs_effect_loop", B, [P, S]),
        ("gs_draw_sprite", None, [P, U, U, U]),
        ("gs_enable_blending", None, [B]),
    ):
        fn = getattr(lib, name)
        fn.argtypes, fn.restype = args, out


@contextmanager
def graphics(lib):
    lib.obs_enter_graphics()
    previous = lib.gs_get_linear_srgb()
    previous_fb = lib.gs_framebuffer_srgb_enabled()
    lib.gs_blend_state_push()
    try:
        yield
    finally:
        lib.gs_enable_framebuffer_srgb(previous_fb)
        lib.gs_set_linear_srgb(previous)
        lib.gs_blend_state_pop()
        lib.obs_leave_graphics()


@contextmanager
def render(lib, shape, color, draw):
    h, w, _ = shape
    target = lib.gs_texrender_create(GS_RGBA, 0)
    if not target:
        raise RuntimeError("No target")
    try:
        if not lib.gs_texrender_begin(target, w, h):
            raise RuntimeError("Begin render")
        try:
            lib.gs_reset_blend_state()
            lib.gs_set_linear_srgb(False)
            lib.gs_enable_framebuffer_srgb(False)
            lib.gs_clear(1, (F * 4)(*color), 1.0, 0)
            lib.gs_ortho(0, w, 0, h, -100, 100)
            draw()
        finally:
            lib.gs_texrender_end(target)
        texture = lib.gs_texrender_get_texture(target)
        if not texture:
            raise RuntimeError("No texture")
        yield texture
    finally:
        lib.gs_texrender_destroy(target)


def readback(lib, texture, shape):
    h, w, _ = shape
    surface = lib.gs_stagesurface_create(w, h, GS_RGBA)
    if not surface:
        raise RuntimeError("No staging surface")
    try:
        lib.gs_stage_texture(surface, texture)
        ptr, pitch = P(), U()
        if not lib.gs_stagesurface_map(surface, c.byref(ptr), c.byref(pitch)):
            raise RuntimeError("Map failed")
        try:
            if not ptr.value or not 4 * w <= pitch.value <= 4 * w + 4096:
                raise RuntimeError("Invalid row pitch")
            data = c.string_at(ptr, pitch.value * h)
            return np.frombuffer(data, np.uint8).reshape(h, pitch.value)[:, :4*w].reshape(shape)
        finally:
            lib.gs_stagesurface_unmap(surface)
    finally:
        lib.gs_stagesurface_destroy(surface)


def place(lib, texture, scale):
    # An off-centre projection maps texels to the saved scene coordinates.
    sx, sy = scale
    h, w, _ = CANVAS
    lib.gs_ortho(-LEFT / sx, (w - LEFT) / sx, -TOP / sy, (h - TOP) / sy, -100, 100)
    effect = lib.obs_get_base_effect(0)  # OBS_EFFECT_DEFAULT, linear sampler
    image = lib.gs_effect_get_param_by_name(effect, b"image") if effect else None
    if not image:
        raise RuntimeError("Missing draw effect")
    lib.gs_effect_set_texture(image, texture)
    passes = 0
    # The destination is clear. Copy the already composited texel, including
    # alpha, instead of applying SRCALPHA to its RGB for a second time.
    lib.gs_blend_state_push()
    try:
        lib.gs_enable_blending(False)
        while lib.gs_effect_loop(effect, b"Draw"):
            lib.gs_draw_sprite(texture, 0, NATIVE[1], NATIVE[0])
            passes += 1
    finally:
        lib.gs_blend_state_pop()
    if passes != 1:
        raise RuntimeError("Unexpected draw pass count")


def capture(lib, source, scale):
    with graphics(lib):
        w, h = lib.obs_source_get_width(source), lib.obs_source_get_height(source)
        if not w or not h:
            return None
        if (h, w, 4) != NATIVE:
            raise RuntimeError("Unexpected source size")

        def draw():
            lib.obs_source_video_render(source)

        images = {}
        with render(lib, NATIVE, (0, 0, 0, 0), draw) as frozen:
            with render(lib, CANVAS, (0, 0, 0, 0), lambda: place(lib, frozen, scale)) as placed:
                images["native"] = readback(lib, frozen, NATIVE)
                images["placed"] = readback(lib, placed, CANVAS)
        for key, bg in (("black", 0), ("white", 1)):
            with render(lib, NATIVE, (bg, bg, bg, 1), draw) as texture:
                images[key] = readback(lib, texture, NATIVE)
        return images
