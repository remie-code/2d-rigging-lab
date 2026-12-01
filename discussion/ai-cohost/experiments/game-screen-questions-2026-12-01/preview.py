"""Render the three screen questions alongside their closest reference performances."""
import importlib.util
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
other = HERE.parent / "speech-motion-nuances-2026-12-01"
spec = importlib.util.spec_from_file_location("motion_preview", other / "preview.py")
preview = importlib.util.module_from_spec(spec)
spec.loader.exec_module(preview)
preview.OUT = preview.ROOT / "tmp/speech-motion" / HERE.name


def asset_clip(asset, key):
    source = json.loads((preview.ASSETS / (asset + ".json")).read_bytes())
    return source["clips"][key]


if __name__ == "__main__":
    studies = json.loads((HERE / "studies.json").read_bytes())
    clips = {study["id"]: study["clip"] for study in studies}
    clips["ref-ponder"] = asset_clip("wonder-nuances", "wonder-ponder-v1")
    clips["ref-ask"] = asset_clip("ask", "ask")
    clips["ref-await"] = next(s["clip"] for s in preview.STUDIES if s["id"] == "interest-await")
    with ThreadPoolExecutor(max_workers=4) as workers:
        counts = dict(workers.map(preview.render, clips.items()))
    preview.compare("comparison", studies, counts)
