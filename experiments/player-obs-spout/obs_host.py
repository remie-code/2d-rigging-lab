"""Minimal 64-bit Windows libobs host. No OBS frontend, profiles or outputs."""
import ctypes as c
from contextlib import contextmanager
import os
from pathlib import Path

import numpy as np


OBS = Path("C:/Program Files/obs-studio")
PLUGIN = Path("C:/ProgramData/obs-studio/plugins/win-spout")
CAPTURE = b"spout_capture"
GS_RGBA = 3
P, S, B, U, I, F, L, Z = (c.c_void_p, c.c_char_p, c.c_bool, c.c_uint32,
                          c.c_int, c.c_float, c.c_int64, c.c_size_t)


class VideoInfo(c.Structure):
    _fields_ = [("graphics_module", S), ("fps_num", U), ("fps_den", U),
                ("base_width", U), ("base_height", U), ("output_width", U),
                ("output_height", U), ("output_format", I), ("adapter", U),
                ("gpu_conversion", B), ("colorspace", I), ("range", I), ("scale_type", I)]


def bind(dll):
    # ABI of the installed libobs 33 x64. Keep all pointer returns explicit.
    def api(name, out=None, *args):
        fn = getattr(dll, name)
        fn.argtypes, fn.restype = args, out

    api("obs_get_version_string", S)
    api("obs_startup", B, S, S, P)
    api("obs_add_data_path", None, S)
    api("obs_reset_video", I, c.POINTER(VideoInfo))
    api("obs_open_module", I, c.POINTER(P), S, S)
    api("obs_init_module", B, P)
    api("obs_get_source_defaults", P, S)
    api("obs_source_properties", P, P)
    api("obs_properties_get", P, P, S)
    api("obs_property_list_format", I, P)
    api("obs_property_list_item_count", Z, P)
    api("obs_property_list_item_int", L, P, Z)
    api("obs_property_list_item_name", S, P, Z)
    api("obs_properties_destroy", None, P)
    api("obs_data_create", P)
    api("obs_data_set_string", None, P, S, S)
    api("obs_data_set_int", None, P, S, L)
    api("obs_data_get_int", L, P, S)
    api("obs_data_release", None, P)
    api("obs_source_create_private", P, S, S, P)
    api("obs_source_get_width", U, P)
    api("obs_source_get_height", U, P)
    for name in ("inc_active", "dec_active", "inc_showing", "dec_showing", "release", "video_render"):
        api("obs_source_" + name, None, P)
    for name in ("obs_shutdown", "obs_enter_graphics", "obs_leave_graphics", "gs_reset_blend_state",
                 "gs_blend_state_push", "gs_blend_state_pop"):
        api(name)
    api("gs_get_linear_srgb", B)
    api("gs_set_linear_srgb", B, B)
    api("gs_framebuffer_srgb_enabled", B)
    api("gs_enable_framebuffer_srgb", None, B)
    api("gs_texrender_create", P, I, I)
    api("gs_texrender_begin", B, P, U, U)
    api("gs_texrender_end", None, P)
    api("gs_texrender_get_texture", P, P)
    api("gs_texrender_destroy", None, P)
    api("gs_clear", None, U, P, F, c.c_uint8)
    api("gs_ortho", None, F, F, F, F, F, F)
    api("gs_stagesurface_create", P, U, U, I)
    api("gs_stage_texture", None, P, P)
    api("gs_stagesurface_map", B, P, c.POINTER(P), c.POINTER(U))
    api("gs_stagesurface_unmap", None, P)
    api("gs_stagesurface_destroy", None, P)


def path_bytes(path):
    return path.as_posix().encode()


@contextmanager
def host(folder):
    if c.sizeof(P) != 8 or c.sizeof(VideoInfo) != 56:
        raise RuntimeError("Need Python x64")
    binaries = OBS / "bin/64bit"
    plugin_bin = PLUGIN / "bin/64bit"
    config = folder / "config"
    config.mkdir()
    with os.add_dll_directory(binaries), os.add_dll_directory(plugin_bin):
        lib = c.CDLL(str(binaries / "obs.dll"))
        bind(lib)
        version = lib.obs_get_version_string().decode()
        if not version.startswith("33.0.3"):
            raise RuntimeError("Unverified libobs ABI " + version)
        if not lib.obs_startup(b"en-US", path_bytes(config), None):
            raise RuntimeError("obs_startup")
        try:
            lib.obs_add_data_path(path_bytes(OBS / "data/libobs") + b"/")
            # VIDEO_FORMAT_RGBA, VIDEO_CS_SRGB, VIDEO_RANGE_FULL. No output attached.
            info = VideoInfo(path_bytes(binaries / "libobs-d3d11.dll"), 60, 1, 640, 360,
                             640, 360, 6, 0, False, 3, 2, 0)
            code = lib.obs_reset_video(c.byref(info))
            if code:
                raise RuntimeError(f"obs_reset_video {code}")
            mod = P()
            code = lib.obs_open_module(c.byref(mod), path_bytes(plugin_bin / "win-spout.dll"),
                                       path_bytes(PLUGIN / "data"))
            if code:
                raise RuntimeError(f"win-spout load failed (open={code})")
            # win-spout 1.9 registers spout_capture before it asks for the
            # unavailable frontend window. Verify registration in settings().
            initialized = lib.obs_init_module(mod)
            print("Full module initialized:", initialized, flush=True)
            yield lib, initialized
        finally:
            lib.obs_shutdown()


def settings(lib, sender):
    defaults = lib.obs_get_source_defaults(CAPTURE)
    if not defaults:
        raise RuntimeError("spout_capture unavailable")
    props = None
    try:
        # The plugin needs a valid source context for its properties callback.
        with receiver(lib, sender, lib.obs_data_get_int(defaults, b"compositemode"),
                      lib.obs_data_get_int(defaults, b"tickspeedlimit")) as source:
            props = lib.obs_source_properties(source)
        if not props:
            raise RuntimeError("spout_capture properties unavailable")
        result = {}
        for key in ("compositemode", "tickspeedlimit"):
            prop = lib.obs_properties_get(props, key.encode())
            if not prop or lib.obs_property_list_format(prop) != 1:
                raise RuntimeError("Missing integer property " + key)
            result[key] = {
                "default": lib.obs_data_get_int(defaults, key.encode()),
                "choices": {lib.obs_property_list_item_name(prop, i).decode():
                            lib.obs_property_list_item_int(prop, i)
                            for i in range(lib.obs_property_list_item_count(prop))},
            }
        if not lib.obs_properties_get(props, b"spoutsenders"):
            raise RuntimeError("No spoutsenders property")
        return result
    finally:
        if props:
            lib.obs_properties_destroy(props)
        if defaults:
            lib.obs_data_release(defaults)


@contextmanager
def receiver(lib, sender, mode, poll):
    options = lib.obs_data_create()
    try:
        lib.obs_data_set_string(options, b"spoutsenders", sender.encode())
        lib.obs_data_set_int(options, b"compositemode", mode)
        lib.obs_data_set_int(options, b"tickspeedlimit", poll)
        source = lib.obs_source_create_private(CAPTURE, f"probe-{mode}".encode(), options)
        if not source:
            raise RuntimeError("obs_source_create_private")
    finally:
        lib.obs_data_release(options)
    lib.obs_source_inc_showing(source)
    lib.obs_source_inc_active(source)
    try:
        yield source
    finally:
        lib.obs_source_dec_active(source)
        lib.obs_source_dec_showing(source)
        lib.obs_source_release(source)


def capture(lib, source, background, linear=False):
    """Read a native-size offscreen composition under the libobs graphics lock."""
    lib.obs_enter_graphics()
    target = surface = None
    previous = lib.gs_get_linear_srgb()
    previous_fb = lib.gs_framebuffer_srgb_enabled()
    lib.gs_blend_state_push()
    try:
        w, h = lib.obs_source_get_width(source), lib.obs_source_get_height(source)
        if not w or not h:
            return None
        if (w, h) not in ((1080, 1920), (720, 840)):
            raise RuntimeError(f"Unexpected source size {w}x{h}")
        target = lib.gs_texrender_create(GS_RGBA, 0)
        if not target or not lib.gs_texrender_begin(target, w, h):
            raise RuntimeError("gs_texrender_begin")
        try:
            lib.gs_reset_blend_state()
            lib.gs_set_linear_srgb(linear)
            lib.gs_enable_framebuffer_srgb(linear)
            color = (F * 4)(background, background, background, 1)
            lib.gs_clear(1, color, 1.0, 0)
            lib.gs_ortho(0, w, 0, h, -100, 100)
            lib.obs_source_video_render(source)
        finally:
            lib.gs_texrender_end(target)
        surface = lib.gs_stagesurface_create(w, h, GS_RGBA)
        if not surface:
            raise RuntimeError("gs_stagesurface_create")
        lib.gs_stage_texture(surface, lib.gs_texrender_get_texture(target))
        ptr, pitch = P(), U()
        if not lib.gs_stagesurface_map(surface, c.byref(ptr), c.byref(pitch)):
            raise RuntimeError("gs_stagesurface_map")
        try:
            data = c.string_at(ptr, pitch.value * h)
            return np.frombuffer(data, np.uint8).reshape(h, pitch.value)[:, :4*w].reshape(h, w, 4)
        finally:
            lib.gs_stagesurface_unmap(surface)
    finally:
        if surface:
            lib.gs_stagesurface_destroy(surface)
        if target:
            lib.gs_texrender_destroy(target)
        lib.gs_enable_framebuffer_srgb(previous_fb)
        lib.gs_set_linear_srgb(previous)
        lib.gs_blend_state_pop()
        lib.obs_leave_graphics()
