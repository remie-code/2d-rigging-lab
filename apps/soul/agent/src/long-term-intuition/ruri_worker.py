"""Line-delimited JSON over private pipes. No diary text in status or errors."""
import hashlib
import json
import os
from pathlib import Path
from queue import Queue
import sys
from threading import Event, Thread
from time import sleep

os.environ.update(HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1",
                  HF_HUB_DISABLE_PROGRESS_BARS="1", TOKENIZERS_PARALLELISM="false",
                  OMP_NUM_THREADS="1", MKL_NUM_THREADS="1", OPENBLAS_NUM_THREADS="1")

import numpy as np
from diary_index import DiaryIndex, StaleSource
from sequence_match import SequenceMatch


stopping = Event()


def commands(stream):
    # A Windows venv launcher may exit before its Python child. EOF must also
    # cancel a long initial build if the parent closes the pipe mid-request.
    inbox = Queue()

    def receive():
        try:
            for line in stream:
                inbox.put(line)
        finally:
            stopping.set()
            inbox.put(None)

    Thread(target=receive, daemon=True).start()
    yield from iter(inbox.get, None)


class Ruri:
    dim = 768

    def __init__(self, model_dir, device):
        self.path = Path(model_dir)
        if not (self.path / "model.safetensors").is_file():
            raise FileNotFoundError("model missing")
        import torch
        from transformers import AutoModel, PreTrainedTokenizerFast
        torch.set_num_threads(2)
        torch.set_num_interop_threads(1)
        self.torch = torch
        self.load = AutoModel.from_pretrained
        self.allow_fallback = device == "auto"
        h = hashlib.sha256("ruri-v3-310m:検索文書: :masked-sum:unit:v1".encode())
        for name in ("config.json", "tokenizer.json", "tokenizer_config.json", "model.safetensors"):
            if stopping.is_set():
                raise SystemExit
            with (self.path / name).open("rb") as f:
                h.update(hashlib.file_digest(f, "sha256").digest())
        self.version = h.hexdigest()
        self.tokenizer = PreTrainedTokenizerFast.from_pretrained(self.path, local_files_only=True)
        try:
            if self.allow_fallback:
                device = "cuda" if torch.cuda.is_available() and torch.cuda.is_bf16_supported() else "cpu"
            self.start(device)
        except RuntimeError:
            if not self.allow_fallback or device == "cpu":
                raise
            self.start("cpu")

    def start(self, device):
        torch = self.torch
        self.model = self.load(self.path, local_files_only=True, use_safetensors=True,
                               dtype=torch.float32 if device == "cpu" else torch.bfloat16,
                               attn_implementation="sdpa").eval().to(device)
        if self.model.config.hidden_size != self.dim or self.model.config.model_type != "modernbert":
            raise ValueError("unexpected model")
        self.device = device

    def encode(self, texts, *, query):
        try:
            return self._encode(texts, query)
        except RuntimeError:
            if not self.allow_fallback or self.device != "cuda":
                raise
        # Release CUDA state before retrying this request in full on CPU.
        del self.model
        self.torch.cuda.empty_cache()
        self.start("cpu")
        return self._encode(texts, query)

    def _encode(self, texts, query):
        torch = self.torch
        prefix = "検索クエリ: " if query else "検索文書: "
        positions = sorted(range(len(texts)), key=lambda i: len(texts[i]))
        output = np.empty((len(texts), self.dim), dtype=np.float32)
        batch = 16 if self.device == "cuda" else 4
        with torch.inference_mode():
            for start in range(0, len(texts), batch):
                if stopping.is_set():
                    raise SystemExit
                ids = positions[start:start + batch]
                x = self.tokenizer([prefix + texts[i] for i in ids], padding=True,
                                   return_token_type_ids=False, return_tensors="pt")
                if x.input_ids.shape[1] > self.model.config.max_position_embeddings:
                    raise ValueError("input too long")
                x = x.to(self.device)
                hidden = self.model(**x).last_hidden_state.float()
                pooled = (hidden * x.attention_mask[:, :, None]).sum(1)
                output[ids] = torch.nn.functional.normalize(pooled).cpu().numpy()
                if not query and len(texts) > batch:
                    sleep(.02)
        return output


def serve(lines, send, factory=Ruri):
    index = None
    matcher = None
    for line in lines:
        try:
            request = json.loads(line)
            op = request["op"]
            if op == "init" and index is None:
                try:
                    encoder = factory(request["modelDir"], request["device"])
                except Exception:
                    send(dict(ok=False, reason="model-unavailable"))
                    return
                index = DiaryIndex(request["cacheDir"], encoder)
                result = {}
            elif op == "refresh" and index:
                matcher = None
                result = index.refresh(request["roleId"], request["dir"], request["files"])
            elif op == "match" and index and index.root:
                if matcher is None:
                    matcher = SequenceMatch(index)
                result = matcher.match(request["scope"], request["texts"])
            elif op == "current" and index:
                result = dict(current=index.current(request["reference"]))
                if index.root is None:
                    raise StaleSource()
                if result["current"] and request.get("passage"):
                    ref = request["reference"]
                    f = index.fragments[(ref["experienceId"], ref["revision"], ref["fragmentId"])]
                    result["passage"] = dict(date=f.date, source=f.source, excerpt=f.excerpt)
            else:
                raise ValueError("invalid request")
            send(dict(ok=True, device=index.encoder.device, **result))
        except StaleSource:
            matcher = None
            send(dict(ok=False, reason="stale-source"))
        except Exception:
            matcher = None
            if index:
                index.clear()
            send(dict(ok=False, reason="index-failed"))


if __name__ == "__main__":
    sys.stdin.reconfigure(encoding="utf-8")
    serve(commands(sys.stdin), lambda message: print(json.dumps(message, allow_nan=False), flush=True))
