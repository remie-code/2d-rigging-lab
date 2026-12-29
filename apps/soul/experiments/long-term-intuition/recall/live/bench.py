"""Local Wave 1 benchmark. Run from the experiment directory with python -B."""
from time import perf_counter, sleep

START = perf_counter()

import argparse
import ctypes
import json
import os
from pathlib import Path
import sys

for name in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS"):
    os.environ[name] = "1"
os.environ.update(HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1",
                  TOKENIZERS_PARALLELISM="false", HF_HUB_DISABLE_PROGRESS_BARS="1")

import numpy as np

ROOT = Path("tmp/recall")
DTW = ROOT / "dtw"
MODEL = "ruri-v3-310m"


class Index:
    """Sort fragments by length so each DTW column uses a contiguous active prefix."""

    def __init__(self, fragments):
        ordered = sorted(((owner, part) for owner, part in fragments if len(part) >= 2),
                         key=lambda pair: -len(pair[1]))
        if not ordered:
            raise ValueError("no eligible fragments")
        owners, parts = zip(*ordered)
        self.ids, self.owner = np.unique(owners, return_inverse=True)
        self.points = np.concatenate(parts, dtype=np.float32)
        self.last = np.cumsum(list(map(len, parts))) - 1
        self.first = np.r_[0, self.last[:-1] + 1]
        self.steps = self.last - self.first
        self.widths = [np.count_nonzero(self.steps >= j) for j in range(1, self.steps.max() + 1)]
        if not np.allclose(np.linalg.norm(self.points, axis=1), 1, atol=1e-5):
            raise ValueError("invalid document vectors")

    def scores(self, query):
        if len(query) < 2 or not np.allclose(np.linalg.norm(query, axis=1), 1, atol=1e-5):
            raise ValueError("expected a sequence of unit vectors")
        sim = query @ self.points.T
        endpoints = (sim[0, self.first] + sim[-1, self.last]) / 2
        prev = np.full((len(self.widths) + 1, len(self.owner)), np.inf)
        prev[0] = 0
        curr = np.full_like(prev, np.inf)
        for i in range(1, len(query)):
            curr[0] = np.inf
            for j, n in enumerate(self.widths, 1):
                col = self.first[:n] + j
                cost = 1 - (sim[i - 1, col - 1] + sim[i, col]) / 2
                straight = np.minimum(prev[j, :n], curr[j - 1, :n])
                curr[j, :n] = cost + np.minimum(straight, prev[j - 1, :n] + cost)
            prev, curr = curr, prev
        local = 1 - prev[self.steps, np.arange(len(self.owner))] / (self.steps + len(query) - 1)
        best = np.full(len(self.ids), -np.inf)
        np.maximum.at(best, self.owner, 0.4 * endpoints + 0.6 * local)
        return best


def update(cache, window, encode):
    # Only retain the preceding window, keyed by exact input in this one clip.
    missing = list(dict.fromkeys(t for t in window if t not in cache))
    fresh = dict(zip(missing, encode(missing), strict=True)) if missing else {}
    new = {t: cache[t] if t in cache else fresh[t] for t in window}
    return new, np.stack([new[t] for t in window]), len(missing)


def load_index():
    # Reuse the original split rules and vector ordering, including excluded rows.
    sys.path.insert(0, str(DTW.resolve()))
    import data
    vectors = np.load(DTW / (MODEL + ".npy"), mmap_mode="r")
    if vectors.shape != (2, len(data.texts), 768):
        raise ValueError("wrong fixture shape")
    ids = {t: i for i, t in enumerate(data.texts)}
    index = Index((row["experienceId"], vectors[1, [ids[t] for t in part]])
                  for row, diary in zip(data.rows, data.diaries, strict=True) for part in diary)
    if len(index.ids) != 1225:
        raise ValueError("wrong experience count")
    queries = [vectors[0, [ids[t] for t in q]].astype(np.float32) for q in data.dummy]
    return index, queries


def verify(index, queries):
    saved = json.loads((DTW / "weights-input.json").read_text(encoding="utf8"))
    errors = []
    for i, query in enumerate(queries, 1):
        reference = saved[f"40-{i}"]
        if set(reference) != set(index.ids):
            raise ValueError("different reference ids")
        errors.extend(abs(index.scores(query) - [reference[k] for k in index.ids]))
    if len(errors) != 6125 or not np.max(errors) < 1e-6:
        raise ValueError("scores differ from the earlier experiment")
    return dict(comparisons=len(errors), maxError=float(np.max(errors)))


def memory(torch, device):
    # Windows PROCESS_MEMORY_COUNTERS, working set includes mapped weights.
    class Counters(ctypes.Structure):
        _fields_ = [("cb", ctypes.c_uint32), ("faults", ctypes.c_uint32),
                    ("peak", ctypes.c_size_t), ("rss", ctypes.c_size_t),
                    ("rest", ctypes.c_size_t * 6)]
    counters = Counters()
    size = ctypes.sizeof(counters)
    if not ctypes.windll.psapi.GetProcessMemoryInfo(ctypes.c_void_p(-1), ctypes.byref(counters), size):
        raise ctypes.WinError()
    sizes = dict(rss=counters.rss, peakRss=counters.peak)
    if device == "cuda":
        sizes.update(allocated=torch.cuda.memory_allocated(), reserved=torch.cuda.memory_reserved(),
                     peakAllocated=torch.cuda.max_memory_allocated(), peakReserved=torch.cuda.max_memory_reserved())
    return {k: round(v / 2**20, 1) for k, v in sizes.items()}


def encoder(torch, transformers, device):
    path = ROOT / "bath" / MODEL
    tokenizer = transformers.PreTrainedTokenizerFast.from_pretrained(path, local_files_only=True)
    model = transformers.AutoModel.from_pretrained(
        path, local_files_only=True, dtype=torch.float32 if device == "cpu" else torch.bfloat16,
        attn_implementation="sdpa").eval().to(device)
    if device == "cuda":
        torch.cuda.synchronize()

    @torch.inference_mode()
    def encode(texts):
        x = tokenizer(["検索クエリ: " + t for t in texts], padding=True,
                      return_token_type_ids=False, return_tensors="pt")
        if x.input_ids.shape[1] >= 2048:
            raise ValueError("outside fixture length limit")
        x = x.to(device)
        hidden = model(**x).last_hidden_state.float()
        pooled = (hidden * x.attention_mask[:, :, None]).sum(1)
        return torch.nn.functional.normalize(pooled).cpu().numpy()

    return encode


def timed(fn, *args):
    start = perf_counter()
    result = fn(*args)
    return result, (perf_counter() - start) * 1000


def distribution(times):
    return [round(float(x), 3) for x in
            (np.median(times), np.quantile(times, .95, method="inverted_cdf"), max(times))]


def benchmark(device):
    import torch
    import transformers
    torch.set_num_threads(2)
    torch.set_num_interop_threads(1)
    setup = dict(imports=(perf_counter() - START) * 1000)
    mem = dict(base=memory(torch, device))
    encode, setup["model"] = timed(encoder, torch, transformers, device)
    (index, _), setup["index"] = timed(load_index)
    mem["loaded"] = memory(torch, device)
    _, setup["first"] = timed(encode, ["準備"])
    setup["ready"] = (perf_counter() - START) * 1000
    mem["ready"] = memory(torch, device)
    samples = []
    for clip in ("arknights", "elden", "endfield"):
        cache = {}
        source = json.loads((ROOT / "present" / (clip + ".inputs.json")).read_text(encoding="utf8"))
        for point in source["points"]:
            events = point["inputs"]["III"]["events"]
            window = [e["text"] for e in events if e["speaker"] in ("you", "soul")]
            (cache, delta, new), diff = timed(update, cache, window, encode)
            row = dict(size=len(window), new=new, delta=diff)
            if len(window) >= 2:
                scores, row["dtw"] = timed(index.scores, delta)
                row["total"] = diff + row["dtw"]
            _, row["single"] = timed(encode, window[-1:])
            full, row["full"] = timed(encode, window)
            if len(window) >= 2:
                row["maxScoreChange"] = float(np.max(abs(scores - index.scores(full))))
            samples.append(row)
            sleep(.08)
    mem["warm"] = memory(torch, device)
    metrics = {k: distribution([r[k] for r in samples if k in r])
               for k in ("single", "full", "delta", "dtw", "total")}
    return dict(device=device, torch=torch.__version__, transformers=transformers.__version__,
                numpy=np.__version__, setupMs=setup, memoryMiB=mem,
                experiences=len(index.ids), fragments=len(index.owner), sentences=len(index.points),
                windows=len(samples), scored=len([r for r in samples if "dtw" in r]),
                fullInputs=sum(r["size"] for r in samples), deltaInputs=sum(r["new"] for r in samples),
                maxScoreChange=max(r.get("maxScoreChange", 0) for r in samples),
                medianP95MaxMs=metrics, samples=samples)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["verify", "cpu", "cuda"])
    mode = parser.parse_args().mode
    report = verify(*load_index()) if mode == "verify" else benchmark(mode)
    print(json.dumps(report, allow_nan=False))
