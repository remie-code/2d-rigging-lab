"""No recordings or files. Transparent, off-screen controls with generated colors."""
from copy import deepcopy
from io import BytesIO
from unittest import TestCase, main
from unittest.mock import MagicMock, patch
from pathlib import Path
import tkinter as tk
from PIL import Image

from compare import Viewer, Renders, SEGMENTS, check, check_sequence, validate, stamp


class Synthetic:
    counts = dict.fromkeys(SEGMENTS, 120)

    @staticmethod
    def pair(name, index, size):
        return [Image.new("RGB", size, (index, side, list(SEGMENTS).index(name))) for side in (1, 2)]


class Tests(TestCase):
    def test_manifest(self):
        pinned = {name: {"drawCount": 120} for name in SEGMENTS}
        valid = dict(version=1, width=960, height=540, fps=60,
                     segments=[{"name": name, "count": 120} for name in SEGMENTS])
        self.assertEqual(validate(valid, pinned), Synthetic.counts)
        for change in ({"name": "wave"}, {"name": "../"}, {"count": 121}, {"count": True}):
            bad = deepcopy(valid)
            bad["segments"][0].update(change)
            with self.assertRaises(ValueError):
                validate(bad, pinned)
        for change in ({"width": 959}, {"fps": 30}, {"version": True}, {"segments": []}):
            with self.assertRaises(ValueError):
                validate(valid | change, pinned)

    def test_unsafe_run(self):
        for run in ("../", "0"*31, "A"*32, "0"*32 + "\n"):
            with self.assertRaises(ValueError):
                Renders(run)

    def test_sequence(self):
        folder = MagicMock()
        path = folder.__truediv__.return_value
        folder.glob.return_value = [path]
        with self.assertRaises(ValueError):
            check_sequence(folder, 2)
        for width in (960, 961):
            stream = BytesIO()
            Image.new("RGB", (width, 540)).save(stream, format="PNG")
            stream.seek(0)
            path.open.return_value = stream
            if width == 960:
                check_sequence(folder, 1)
            else:
                with self.assertRaises(ValueError):
                    check_sequence(folder, 1)

    def test_paths(self):
        renders = object.__new__(Renders)
        renders.base, renders.counts = Path("synthetic"), Synthetic.counts
        with patch("compare.Image.open") as reader:
            image = reader.return_value.__enter__.return_value
            image.size, image.is_animated = (960, 540), False
            renders.pair("wave", 3, (960, 540))
            self.assertEqual([c.args[0] for c in reader.call_args_list],
                             [renders.base/"wave"/side/"00000003.png" for side in ("left", "right")])

    def test_display(self):
        root = tk.Tk()
        root.withdraw()
        root.attributes("-alpha", 0)
        viewer = Viewer(root, Synthetic())
        try:
            root.geometry("900x460+5000+5000")
            root.deiconify()
            root.update()
            viewer.fit()
            self.assertGreaterEqual(viewer.size[0], 352)
            for widget in (*viewer.speeds.values(), *viewer.tabs.values(), viewer.position):
                self.assertTrue(widget.winfo_ismapped())
                self.assertGreaterEqual(widget.winfo_width(), widget.winfo_reqwidth())
            check(viewer)
            viewer.tabs["wave"].invoke()
            viewer.slider.event_generate("<Button-1>", x=viewer.slider.coords(40)[0], y=5)
            self.assertEqual(viewer.index, 40)
            viewer.seek(23)
            viewer.step(1)
            self.assertEqual(viewer.index, 24)
            self.assertEqual(stamp(viewer.index), "00:00.400")
            for side, photo in enumerate(viewer.photos, 1):
                self.assertEqual(root.tk.call(str(photo), "get", 0, 0), (24, side, 2))
            viewer.speeds[0.5].invoke()
            self.assertEqual(viewer.rate, 0.5)
            viewer.play.invoke()
            root.after(240, root.quit)
            root.mainloop()
            viewer.play.invoke()
            self.assertFalse(viewer.playing)
            self.assertGreater(viewer.index, 24)
            viewer.seek(999)
            self.assertEqual(viewer.index, 119)
            viewer.toggle()
            self.assertEqual(viewer.index, 0)
            viewer.tabs["both"].invoke()
            self.assertFalse(viewer.playing)
            self.assertFalse(viewer.pending)
            self.assertEqual(viewer.name, "both")
        finally:
            viewer.close()


if __name__ == "__main__":
    main()
