"""Synchronized local playback of paired avatar renders. No camera, network or recording."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
import struct
import subprocess
import sys
import time
import tkinter as tk

from PIL import Image, ImageTk

ROOT = Path("C:/workspace/remie/private/hand-tracking/product/D")
SEGMENTS = {"talk": "会話", "raise": "挙手", "wave": "手振り", "gestures": "指の形",
            "both": "両手", "touch": "頬と顎", "return": "画角復帰", "free": "自由会話"}
SIZE = (960, 540)
FPS = 60
BG, BAR, TEXT, MUTED, ACCENT = "#121923", "#202d3d", "#f4f7fb", "#adbed2", "#62e3ce"


def require(condition):
    if not condition:
        raise ValueError("Invalid comparison")


def validate(data, pinned):
    require(set(data) == {"version", "width", "height", "fps", "segments"})
    for key, value in (("version", 1), ("width", 960), ("height", 540), ("fps", FPS)):
        require(type(data[key]) is int and data[key] == value)
    require(type(data["segments"]) is list and len(data["segments"]) == len(SEGMENTS))
    counts = {}
    for entry in data["segments"]:
        require(set(entry) == {"name", "count"})
        name, count = entry["name"], entry["count"]
        require(name in SEGMENTS and name not in counts and type(count) is int and 0 < count <= 100_000_000)
        require(count == pinned[name]["drawCount"])
        counts[name] = count
    return counts


def check_sequence(folder, count):
    frames = set(folder.glob("*.png"))
    require(len(frames) == count)
    for index in range(count):
        path = folder / f"{index:08}.png"
        require(path in frames and path.is_file())
        with path.open("rb") as stream:
            require(stream.read(16) == b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")
            require(struct.unpack(">II", stream.read(8)) == SIZE)


class Renders:
    def __init__(self, run):
        require(re.fullmatch("[0-9a-f]{32}", run))
        subprocess.run(["pwsh.exe", "-NoProfile", "-NonInteractive", "-File",
                        str(Path(__file__).with_name("access.ps1")), run],
                       capture_output=True, timeout=120, check=True)
        self.base = ROOT / run
        pinned = json.loads((ROOT / "w1-inputs.json").read_text("utf-8"))["clips"]
        data = json.loads((self.base / "comparison.json").read_text("utf-8"))
        self.counts = validate(data, pinned)
        for name, count in self.counts.items():
            for side in ("left", "right"):
                check_sequence(self.base / name / side, count)

    def pair(self, name, index, size):
        require(name in SEGMENTS and 0 <= index < self.counts[name])
        images = []
        for side in ("left", "right"):
            path = self.base / name / side / f"{index:08}.png"
            with Image.open(path, formats=("PNG",)) as image:
                require(image.size == SIZE and not image.is_animated)
                rgb = image.convert("RGB")
                images.append(rgb if size == SIZE else rgb.resize(size, Image.Resampling.BILINEAR))
        return images


def stamp(frame):
    ms = round(frame * 1000 / FPS)
    return f"{ms // 60000:02}:{ms // 1000 % 60:02}.{ms % 1000:03}"


class Viewer:
    def __init__(self, root, renders):
        self.root, self.renders = root, renders
        self.pool = ThreadPoolExecutor(max_workers=3)
        self.pending = {}
        self.playing = False
        self.rate = 1
        self.size = (480, 270)
        self.resize_job = self.tick_job = None
        root.configure(bg=BG)
        root.title("ハンドトラッキング   /   同期比較")
        width = max(900, min(1740, root.winfo_screenwidth() - 100))
        root.geometry(f"{width}x{min(root.winfo_screenheight()-100, width*9//32+222)}")
        root.minsize(900, 460)
        root.protocol("WM_DELETE_WINDOW", self.close)
        root.report_callback_exception = self.failed
        top = self.row(14)
        self.label(top, "ハンドトラッキング", 15, TEXT).pack(side="left")
        self.label(top, "同期比較   /   60 fps", 10, MUTED).pack(side="right")
        tabs = self.row(9)
        self.tabs = {}
        for key, title in SEGMENTS.items():
            btn = self.button(tabs, title, lambda name=key: self.select(name))
            btn.pack(side="left", fill="x", expand=True, padx=2)
            self.tabs[key] = btn
        labels = self.row(9)
        self.label(labels, "実験版", 11, ACCENT).pack(side="left", expand=True)
        self.label(labels, "製品版", 11, "#ffc186").pack(side="right", expand=True)
        controls = self.row(7, bottom=True)
        self.play = self.button(controls, "再生", self.toggle)
        self.play.configure(width=8, bg=ACCENT, fg=BG)
        self.play.pack(side="left")
        for text, action in (("先頭", lambda: self.seek(0)), ("−1 コマ", lambda: self.step(-1)),
                             ("＋1 コマ", lambda: self.step(1))):
            self.button(controls, text, action).pack(side="left", padx=(6, 0))
        self.position = self.label(controls, "", 10, TEXT)
        self.position.pack(side="left", expand=True)
        self.speeds = {}
        for rate in (0.25, 0.5, 1, 2):
            btn = self.button(controls, f"{rate}×", lambda r=rate: self.speed(r))
            btn.pack(side="left", padx=2)
            self.speeds[rate] = btn
        self.mark(self.speeds, self.rate)
        self.slider = tk.Scale(root, from_=0, orient="horizontal", showvalue=False, bg=BG,
                               troughcolor=BAR, activebackground=ACCENT, highlightthickness=0,
                               bd=0, sliderlength=18, width=10, takefocus=False)
        self.slider.pack(side="bottom", fill="x", padx=16, pady=(8, 0))
        self.slider.bind("<Button-1>", self.scrub)
        self.slider.bind("<B1-Motion>", self.scrub)
        self.stage = tk.Canvas(root, bg=BG, highlightthickness=0, width=1, height=1)
        self.stage.pack(fill="both", expand=True, padx=16, pady=(6, 0))
        self.stage.bind("<Configure>", self.resize)
        root.bind("<space>", lambda _: self.toggle())
        root.bind("<Left>", lambda _: self.step(-1))
        root.bind("<Right>", lambda _: self.step(1))
        root.bind("<Home>", lambda _: self.seek(0))
        self.select("gestures")

    def row(self, margin, bottom=False):
        frame = tk.Frame(self.root, bg=BG)
        frame.pack(side="bottom" if bottom else "top", fill="x", padx=16,
                   pady=(margin, 14 if bottom else 0))
        return frame

    @staticmethod
    def label(parent, text, size, color):
        return tk.Label(parent, text=text, fg=color, bg=BG, font=("Yu Gothic UI", -size-4, "bold"))

    @staticmethod
    def button(parent, text, action):
        return tk.Button(parent, text=text, command=action, bg=BAR, fg=TEXT, bd=0, padx=10, pady=5,
                         activebackground="#314459", activeforeground=TEXT, relief="flat",
                         font=("Yu Gothic UI", -14, "bold"), takefocus=False, cursor="hand2")

    @staticmethod
    def mark(group, key):
        for name, btn in group.items():
            btn.configure(bg="#224e52" if name == key else BAR, fg=ACCENT if name == key else TEXT)

    def resize(self, _event):
        if self.resize_job:
            self.root.after_cancel(self.resize_job)
        self.resize_job = self.root.after(80, self.fit)

    def fit(self):
        self.resize_job = None
        unit = max(1, min(60, (self.stage.winfo_width()-8)//32, self.stage.winfo_height()//9))
        self.size = (unit*16, unit*9)
        self.clear()
        self.show(self.index)

    def clear(self):
        for job in self.pending.values():
            job.cancel()
        self.pending.clear()

    def show(self, index):
        # Display only complete pairs. Neither panel can advance independently.
        cached = self.pending.pop(index, None)
        pair = cached.result() if cached else self.renders.pair(self.name, index, self.size)
        photos = [ImageTk.PhotoImage(image, master=self.root) for image in pair]
        x, y = self.stage.winfo_width()//2, self.stage.winfo_height()//2
        self.stage.delete("all")
        for photo, dx in zip(photos, (-1, 1)):
            self.stage.create_image(x + dx * (self.size[0]//2+4), y, image=photo)
        self.photos = photos
        self.index = index
        self.slider.set(index)
        self.position.configure(text=f"{stamp(index)}  /  {stamp(self.last)}     {index+1} / {self.last+1} コマ")

    def select(self, name):
        self.pause()
        self.name, self.last = name, self.renders.counts[name]-1
        self.mark(self.tabs, name)
        self.slider.configure(to=self.last)
        self.show(0)

    def scrub(self, event):
        start, end = self.slider.coords(0)[0], self.slider.coords(self.last)[0]
        self.seek(round((event.x-start)*self.last/max(1, end-start)))
        return "break"

    def seek(self, frame):
        self.pause()
        self.show(max(0, min(self.last, frame)))

    def step(self, delta):
        self.seek(self.index + delta)

    def speed(self, rate):
        self.rate = rate
        self.mark(self.speeds, rate)
        self.start = time.monotonic()
        self.origin = self.index

    def pause(self):
        if self.tick_job:
            self.root.after_cancel(self.tick_job)
        self.tick_job = None
        self.playing = False
        self.play.configure(text="再生")
        self.clear()

    def toggle(self):
        if self.playing:
            self.pause()
            return
        if self.index == self.last:
            self.show(0)
        self.playing = True
        self.play.configure(text="一時停止")
        self.speed(self.rate)
        self.tick()

    def tick(self):
        self.tick_job = None
        target = min(self.last, self.origin + int((time.monotonic()-self.start) * self.rate * FPS))
        if target > self.index:
            for frame in list(self.pending):
                if frame < target:
                    self.pending.pop(frame).cancel()
            self.show(target)
        if self.index == self.last:
            self.pause()
            return
        for frame in range(self.index+1, min(self.last+1, self.index+7)):
            if frame not in self.pending:
                self.pending[frame] = self.pool.submit(self.renders.pair, self.name, frame, self.size)
        self.tick_job = self.root.after(3, self.tick)

    def close(self):
        self.pause()
        self.pool.shutdown(wait=True, cancel_futures=True)
        self.root.destroy()

    def failed(self, *_):
        self.close()
        self.error = True


def check(view):
    # Use the same synchronized display path in a withdrawn window.
    for name in SEGMENTS:
        view.select(name)
        for frame in (0, view.last//2, view.last):
            view.seek(frame)
            require(view.index == frame and len(view.photos) == 2)
    view.select("gestures")
    view.speed(0.5)
    view.toggle()
    view.root.after(300, view.root.quit)
    view.root.mainloop()
    view.pause()
    require(view.index > 0 or view.last == 0)


def main():
    parser = argparse.ArgumentParser(description="アバターの同期比較")
    parser.add_argument("run")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    renders = Renders(args.run)
    window = tk.Tk()
    window.withdraw()
    view = Viewer(window, renders)
    if args.check:
        try:
            check(view)
            print("8 segments, paired first/middle/last displays passed")
        finally:
            view.close()
    else:
        window.deiconify()
        window.mainloop()
        require(not getattr(view, "error", False))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit("比較を中止しました。試行 ID、アクセス権、台帳、左右の画像を確認してください。")
