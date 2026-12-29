"""Build local image/text vectors. Downloads are deliberately a separate step."""

import hashlib
import json
import os
from pathlib import Path
import subprocess
from time import perf_counter

os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1")

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "tmp/vision"
MODEL = OUT / "model"
REVISION = "75de2d55ec2d0b4efc50b3e9ad70dba96a7b2fa2"
MAX_INPUT = 64


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def add_texts(texts, rows):
    seen = set()
    for row in rows:
        key, text = row["id"], row["text"]
        if not isinstance(key, str) or not key or key in seen or not text.strip():
            raise ValueError("Missing or duplicate experience")
        if texts.setdefault(key, text) != text:
            raise ValueError(f"Inconsistent experience text for {key}")
        seen.add(key)


def corpus(clips):
    texts, commits = {}, {}
    for clip in clips:
        name = clip["clipId"]
        for snapshot in ("previous-day", "month-earlier"):
            path = ROOT / "tmp/memory" / name / f"{snapshot}-experiences.json"
            data = read(path)
            if (data["clipId"], data["snapshot"]) != (name, snapshot) or not data["experiences"]:
                raise ValueError(f"Missing or mismatched snapshot {path}")
            commits[f"{name}/{snapshot}"] = data["commit"]
            add_texts(texts, data["experiences"])
    return texts, commits


def divide(tokens, eos, pad):
    if not tokens:
        raise ValueError("Empty tokenization")
    for start in range(0, len(tokens), MAX_INPUT - 1):
        piece = tokens[start:start + MAX_INPUT - 1]
        yield piece + [eos] + [pad] * (MAX_INPUT - 1 - len(piece)), len(piece)


def normalize(rows):
    norms = np.linalg.norm(rows, axis=1, keepdims=True)
    if not np.isfinite(norms).all() or np.any(norms == 0):
        raise ValueError("Invalid embedding")
    return rows / norms


def combine(vectors, owners, lengths):
    result = np.zeros((owners[-1] + 1, vectors.shape[1]), dtype=np.float32)
    np.add.at(result, owners, normalize(vectors) * np.asarray(lengths, dtype=np.float32)[:, None])
    return normalize(result)


def frame_ids(clip, manifest):
    if any(manifest[k] != v for k, v in clip.items()) or manifest["stepMs"] != 100:
        raise ValueError("Unexpected stimulus")
    if len(manifest["ptsUs"]) != clip["durationMs"] // 100:
        raise ValueError("Incorrect frame count")
    ids = []
    for ms in range(0, clip["durationMs"], 1000):
        lag = (clip["startMs"] + ms) * 1000 - manifest["ptsUs"][ms // 100]
        if not 0 <= lag < 100000:
            raise ValueError("Stale or future image")
        ids.append(f"{clip['clipId']}:{ms}")
    return ids


def frames(clip):
    base = ROOT / "tmp/stimuli" / clip["clipId"]
    ids = frame_ids(clip, read(base / "manifest.json"))
    # Select actual ticks 0,10,...; an fps filter can instead choose a later frame.
    command = ["ffmpeg", "-nostdin", "-v", "error", "-i", str(base / "replay.mp4"),
               "-vf", r"select=not(mod(n\,10))", "-fps_mode", "passthrough",
               "-an", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]
    with subprocess.Popen(command, stdout=subprocess.PIPE) as proc:
        try:
            for key in ids:
                buf = proc.stdout.read(704 * 400 * 3)
                yield key, np.frombuffer(buf, np.uint8).reshape(400, 704, 3)
            if proc.stdout.read(1) or proc.wait() != 0:
                raise ValueError("Unexpected replay length or decode error")
        finally:
            if proc.poll() is None:
                proc.kill()


def save(name, ids, vectors):
    if len(ids) != len(vectors) or len(set(ids)) != len(ids):
        raise ValueError("Mismatched vector rows")
    if not np.allclose(np.linalg.norm(vectors, axis=1), 1, atol=1e-5):
        raise ValueError("Not normalized")
    vectors.astype("<f4", copy=False).tofile(OUT / f"{name}.f32")
    (OUT / f"{name}.json").write_text(json.dumps({"dim": vectors.shape[1], "ids": ids}), encoding="utf-8")


class Encoder:
    def __init__(self):
        import torch
        from transformers import AutoModel, AutoTokenizer, SiglipImageProcessor

        self.torch = torch
        self.device = "cuda" if torch.cuda.is_available() else "cpu"
        self.dtype = torch.float16 if self.device == "cuda" else torch.float32
        self.model = AutoModel.from_pretrained(MODEL, local_files_only=True, use_safetensors=True,
                                               dtype=self.dtype).to(self.device).eval()
        self.tokenizer = AutoTokenizer.from_pretrained(MODEL, local_files_only=True)
        self.processor = SiglipImageProcessor.from_pretrained(MODEL, local_files_only=True)
        if self.model.config.text_config.max_position_embeddings != MAX_INPUT:
            raise ValueError("Unexpected text input length")
        if self.device == "cuda":
            torch.cuda.synchronize()

    def images(self, arrays):
        with self.torch.inference_mode():
            pixels = self.processor(images=arrays, return_tensors="pt").pixel_values.to(self.device, self.dtype)
            return normalize(self.model.get_image_features(pixel_values=pixels).float().cpu().numpy())

    def texts(self, values):
        tok = self.tokenizer
        tokens = tok([x.lower() for x in values], add_special_tokens=False, truncation=False)["input_ids"]
        rows, owners, lengths = [], [], []
        for owner, ids in enumerate(tokens):
            for row, length in divide(ids, tok.eos_token_id, tok.pad_token_id):
                rows.append(row)
                owners.append(owner)
                lengths.append(length)
        vectors = []
        with self.torch.inference_mode():
            for i in range(0, len(rows), 128):
                ids = self.torch.tensor(rows[i:i + 128], device=self.device)
                vectors.append(self.model.get_text_features(input_ids=ids).float().cpu().numpy())
        return combine(np.concatenate(vectors), owners, lengths), {
            "windows": len(rows), "split": sum(len(x) >= MAX_INPUT for x in tokens),
            "maxTokens": max(map(len, tokens)), "tokens": sum(lengths),
        }


def build():
    started = perf_counter()
    with (MODEL / "model.safetensors").open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != "612923381c76ec5a9bed335d1c48827e3f2e506ac31b044b63b2031fadee6a0b":
            raise ValueError("Unexpected weights")
    clips = read(ROOT / "stimuli/clips.json")
    texts, commits = corpus(clips)
    before_load = perf_counter()
    encoder = Encoder()
    loaded = perf_counter()
    vectors, counts = encoder.texts(list(texts.values()))
    save("texts", list(texts), vectors)
    text_done = perf_counter()
    images, keys, samples = [], [], []
    for clip in clips:
        batch = []
        for i, (key, image) in enumerate(frames(clip)):
            keys.append(key)
            batch.append(image)
            if i % 10 == 0:
                samples.append(image)
            if len(batch) == 32:
                images.append(encoder.images(batch))
                batch.clear()
        if batch:
            images.append(encoder.images(batch))
    pixels = np.concatenate(images)
    save("frames", keys, pixels)
    image_done = perf_counter()
    times = []
    encoder.images(samples[:1])
    for sample in samples:
        t = perf_counter()
        encoder.images([sample])
        times.append((perf_counter() - t) * 1000)
    # Fixed diagnostic only. These labels never enter the index or retrieval.
    prompts = ["マス目の盤上に味方を配置する戦略ゲーム", "剣を持つ戦士が巨大な獣と戦う暗い石造りの広間",
               "トランプの数字と絵札が並ぶブラックジャックの画面"]
    labels, _ = encoder.texts(prompts)
    summary = {
        "revision": REVISION, "commits": commits, "device": encoder.device, "dtype": str(encoder.dtype),
        "texts": len(texts), **counts, "frames": len(keys), "dim": pixels.shape[1],
        "readAndVerifySec": before_load - started, "loadSec": loaded - before_load,
        "textSec": text_done - loaded, "imageSec": image_done - text_done,
        "singleImageMs": {"n": len(times), "p50": np.percentile(times, 50), "p95": np.percentile(times, 95)},
        "diagnosticCosine": (pixels @ labels.T).reshape(len(clips), -1, len(labels)).mean(1).tolist(),
    }
    if encoder.device == "cuda":
        cuda = encoder.torch.cuda
        summary.update(gpu=cuda.get_device_name(), peakAllocatedMiB=cuda.max_memory_allocated() / 2**20,
                       peakReservedMiB=cuda.max_memory_reserved() / 2**20)
    report = json.dumps(summary, indent=2)
    (OUT / "metrics.json").write_text(report, encoding="utf-8")
    print(report)


if __name__ == "__main__":
    build()
