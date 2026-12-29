"""Recompute only D6 from the frozen 12/26 inputs. CUDA is opt-in and local."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys

HERE = Path(__file__).resolve().parent
SPAN = HERE.parent / "tmp/span"
ROOT = HERE.parent / "tmp/live-replay/chappy"
AGENT = HERE.parents[2] / "agent"
sys.path.insert(0, str(AGENT / "src/long-term-intuition"))
import numpy as np
from diary_index import digest, diary_date, read_body, sentence_paragraphs


def frozen(name, expected):
    path = SPAN / name
    if sha256(path.read_bytes()).hexdigest() != expected:
        raise ValueError("unexpected snapshot: " + name)
    return np.load(path, allow_pickle=False) if name.endswith(".npy") else json.loads(path.read_bytes())


def projection(current, include_single):
    tree = subprocess.check_output(["git", "-C", str(ROOT), "ls-tree", "-rz", "HEAD"]).decode()
    original, docs, sentences, targets = [], [], [], []
    scope = digest(ROOT.name, str(ROOT))
    for entry in tree.rstrip("\0").split("\0"):
        meta, path = entry.split("\t", 1)
        if not diary_date(path) or path.startswith("_photos/") or diary_date(path) >= "2026-12-26":
            continue
        blob = meta.split()[2]
        revision = digest(scope, path, blob)
        paragraphs = list(sentence_paragraphs(read_body(ROOT, path, blob)))
        parts = []
        target = None
        for p in paragraphs:
            if len(p) >= 2:
                original.append([path, [s.text for s in p]])
            if len(p) >= 2 or include_single:
                if path == "elden-ring/2026/12/2026-12-23.md" and p[0].line == 53:
                    assert len(p) == 6
                    target = len(parts) + 3  # previous study: both the third and fourth sentences
                parts.extend(p)
        for start in range(len(parts) - 5):
            window = parts[start:start + 6]
            if target is not None and start <= target - 1 and start + 5 >= target:
                targets.append(len(docs))
            source = f"{path}#L{window[0].line}-L{window[-1].line}:S{start+1}-S{start+6}"
            docs.append(dict(revision=revision, start=start, offset=len(sentences) + start,
                             source=source, excerpt="".join(s.text for s in window)))
        sentences.extend(s.text for s in parts)
    assert len(original) == 2561 and len(set(path for path, _ in original)) == 134
    assert original == [[src.split("#")[0], parts] for src, parts in current]
    assert targets and (include_single or len(docs) == 10056)
    return docs, sentences, np.array(targets)


def similarities(sim, queries, starts):
    # Keep the original windows.py float32 output, path weighting and operation order.
    n = queries.shape[1]
    out = np.empty((len(queries), len(starts)), np.float32)
    for a in range(0, len(starts), 384):
        x = starts[a:a+384]
        prev = [0] + [np.inf] * 5
        first = sim[queries[:, 0, None], x]
        last = sim[queries[:, 0, None, None], x[:, None] + np.arange(6)]
        for i in range(1, n):
            cur = [np.inf]
            nxt = sim[queries[:, i, None, None], x[:, None] + np.arange(6)]
            for j in range(1, 6):
                cost = 1 - (last[:, :, j-1] + nxt[:, :, j]) * .5
                cur.append(cost + np.minimum(np.minimum(prev[j], cur[-1]), prev[j-1] + cost))
            prev, last = cur, nxt
        out[:, a:a+len(x)] = .2 * (first + nxt[:, :, -1]) + .6 * (1 - cur[-1] / (n + 4))
    return out


def rank(matrix, targets):
    ids = np.argsort(-matrix, axis=1, kind="stable")[:, :30]
    top = np.take_along_axis(matrix, ids, axis=1)
    z = (top - matrix.mean(1, dtype=float)[:, None]) / matrix.std(1, dtype=float)[:, None]
    best = targets[matrix[:, targets].argmax(1)]
    ranks = 1 + (matrix > matrix[np.arange(len(best)), best, None]).sum(1)
    return [dict(ids=i.tolist(), z=s.tolist(), values=v.tolist(), target=int(t), rank=int(r))
            for i, s, v, t, r in zip(ids, z, top, best, ranks, strict=True)]


def controls(tests, with_prefix):
    for i, turns in enumerate(tests):
        yield dict(case=i, label="元の5発言", turns=turns)
        if with_prefix:
            prefixes = [
                ("直前の展開", ["よし、もう一回行こう。", "今度は落ち着いていこうね。", "うん、後半までは安定してきた。"]),
                ("配信の時間", ["もうこんな時間か。", "そろそろ区切りにする？", "あと一回だけ挑戦させて。"]),
                ("視聴者の応援", ["コメントで応援してくれてる。", "みんな見守ってくれてるね。", "ありがとう、今度こそいけるかな。"]),
            ] if i != 2 else [
                ("片付け", ["だいぶ片付いたね。", "机もきれいになったよ。", "あとは明日でいいか。"]),
                ("時間", ["もうこんな時間か。", "明日は朝早いんだよね。", "うん、ちょっと眠くなってきた。"]),
                ("配信", ["コメントもひと通り読んだね。", "みんなありがとう。", "ずいぶん長く話したね。"]),
            ]
            for label, prefix in prefixes:
                yield dict(case=i, label=label, turns=prefix + turns)


def main(cuda):
    current, _, corpus, queries = frozen("meta.json", "6696d13533b63abee072ed6a78f859053609151b5c982920474b10b92e039178")
    inputs = frozen("inputs.json", "67da28d9236b35cbc3d7a070c65b0f7ceac5c55d79b6b9378228546fc9041534")
    prior = frozen("d6raw.json", "9c6a9a53a944d3807da1cece576b8422bca4b57176442fe16087a8f89f09fd8c")
    docs = frozen("doc.npy", "bd8d7dcf5d32d10c4fab7cd5f17b2151fa72fb65156b2b4522b57c4ce537da31")
    q = frozen("single.npy", "449511ac74a245aa24f1a85fad02a892a4480b8ba0e61e4b016b30bd6a1875f6")
    sim = q @ docs.T
    cases = list(controls(inputs["tests"], cuda))
    variants = [projection(current, flag) for flag in (False, True)]
    print("D6 candidates:", [len(v[0]) for v in variants], flush=True)
    if cuda:
        local = json.loads((AGENT / "vendor/long-term-intuition/local.json").read_text(encoding="utf-8-sig"))
        from ruri_worker import Ruri
        encoder = Ruri(local["modelDir"], "cuda")
        known = set(corpus)
        extra_docs = list(dict.fromkeys(s for s in variants[1][1] if s not in known))
        known = set(queries)
        extra_q = list(dict.fromkeys(s for c in cases for s in c["turns"] if s not in known))
        if extra_docs:
            more = encoder.encode(extra_docs, query=False)
            sim = np.hstack([sim, q @ more.T])
            docs = np.vstack([docs, more])
            corpus.extend(extra_docs)
        if extra_q:
            more = np.stack([encoder.encode([s], query=True)[0] for s in extra_q])
            sim = np.vstack([sim, more @ docs.T])
            queries.extend(extra_q)
        print("New documents / queries:", len(extra_docs), len(extra_q), flush=True)
        del encoder
    ds, qs = ({s: i for i, s in enumerate(items)} for items in (corpus, queries))
    common = prior["common"]
    live = np.array([[qs[u["text"]] for u in inputs["us"][i-7:i+1]] for i in common])
    result = []
    for flag, (windows, sentences, targets) in enumerate(variants if cuda else variants[:1]):
        table = sim[:, [ds[s] for s in sentences]]
        starts = np.array([w["offset"] for w in windows])
        rows = rank(similarities(table, live, starts), targets)
        if not flag:
            ids, z = prior["out"]["8"]
            assert all(w["excerpt"] == d[4] for w, d in zip(windows, prior["docs"], strict=True))
            np.testing.assert_array_equal([r["ids"] for r in rows], ids)
            np.testing.assert_allclose([r["z"] for r in rows], z, atol=1e-10, rtol=0)
        trials = []
        for n in ([5, 8] if cuda else [5]):
            selected = [c for c in cases if len(c["turns"]) == n]
            idx = np.array([[qs[s] for s in c["turns"]] for c in selected])
            ranked = rank(similarities(table, idx, starts), targets)
            trials.extend([{**c, "row": row} for c, row in zip(selected, ranked, strict=True)])
        if not flag:
            assert [c["row"]["rank"] for c in trials[:5]] == [1, 1, 23, 2, 7]
        result.append(dict(windows=windows, rows=rows, trials=trials))
    print("Verified 1,726 baseline rankings and five target ranks")
    name = "d6-comparison.json" if cuda else "d6-base.json"
    (SPAN / name).write_text(json.dumps(dict(common=common, variants=result),
            ensure_ascii=False, allow_nan=False, separators=(",", ":")), encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--cuda", action="store_true", help="add single paragraphs and prefixes, write comparison")
    main(parser.parse_args().cuda)
