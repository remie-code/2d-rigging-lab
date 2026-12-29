"""Compute independent speech and passage embeddings, no cross-row quantization."""
import hashlib
import json
import sys
from pathlib import Path
from time import perf_counter

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'matching'))
from embed import key, read

OUT = ROOT / 'tmp/recall/embedding'
MODEL = ROOT / 'tmp/matching/model'
KINDS = ('I', 'II', 'III')


def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def clips():
    for clip in read(ROOT / 'stimuli/clips.json'):
        name = clip['clipId']
        p = OUT.parent / 'past' / (name + '-cues.json')
        q = OUT.parent / 'present' / (name + '.inputs.json')
        past, present = read(p), read(q)
        if any(d['clipId'] != name or d['schemaVersion'] != 1 for d in (past, present)):
            raise ValueError('Mismatched input')
        yield past, present, dict(past=digest(p), present=digest(q))


def reversed_query(row):
    # Keep timestamps at their slots and reverse only speaker/utterance pairs.
    events = row['events']
    lines = row['text'].split('\n')
    if len(lines) != len(events) or any('／' not in x for x in lines):
        raise ValueError('Unexpected transcript format')
    return '\n'.join(a.split('／', 1)[0] + '／' + b.split('／', 1)[1]
                     for a, b in zip(lines, reversed(lines)))


def items():
    for past, present, _ in clips():
        for exp in past['experiences']:
            for kind in 'ABCD':
                for text in exp[kind]:
                    yield 'passage', text
        for point in present['points']:
            for kind in KINDS:
                row = point['inputs'][kind]
                yield 'query', row['text']
                if len(row['events']) > 1:
                    yield 'query', reversed_query(row)


def split_tokens(tokens, prefix):
    # Every chunk has its own role prefix, BOS and EOS. No text is dropped.
    if tokens[:len(prefix)] != prefix or len(tokens) <= len(prefix) + 1:
        raise ValueError('Unexpected prefix')
    size = 511 - len(prefix)
    for start in range(len(prefix), len(tokens)-1, size):
        body = tokens[start:min(len(tokens)-1, start+size)]
        yield prefix + body + tokens[-1:], len(body)


def encode(session, vocab, role, text):
    tokens = vocab.encode(role + ': ' + text).ids
    prefix = vocab.encode(role + ':').ids[:-1]
    total = np.zeros(384, dtype=np.float64)
    for part, count in split_tokens(tokens, prefix):
        ids = np.array([part], dtype=np.int64)
        out = session.run(None, {'input_ids': ids, 'attention_mask': np.ones_like(ids),
                                 'token_type_ids': np.zeros_like(ids)})[0][0].mean(axis=0)
        total += count * out / np.linalg.norm(out)
    vector = total / np.linalg.norm(total)
    if not np.isfinite(vector).all():
        raise ValueError('Invalid embedding')
    return vector.astype(np.float32), len(tokens)


def load_model():
    import onnxruntime as ort
    from tokenizers import Tokenizer
    model, vocab = MODEL / 'model_quantized.onnx', MODEL / 'tokenizer.json'
    if digest(model) != 'f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193' or \
       digest(vocab) != '0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39':
        raise ValueError('Unexpected E5 version')
    vocab = Tokenizer.from_file(str(vocab))
    vocab.no_padding()
    vocab.no_truncation()
    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    options.inter_op_num_threads = 1
    session = ort.InferenceSession(str(model), options, providers=['CPUExecutionProvider'])
    return session, vocab


def main():
    start = perf_counter()
    session, vocab = load_model()
    inputs = {key(role, text): (role, text) for role, text in items()}
    vectors = []
    stats = {r: {'timesMs': [], 'tokens': []} for r in ['query', 'passage']}
    print('inputs', len(inputs), flush=True)
    for role, text in inputs.values():
        t = perf_counter()
        vector, n = encode(session, vocab, role, text)
        stats[role]['timesMs'].append((perf_counter()-t)*1000)
        stats[role]['tokens'].append(n)
        vectors.append(vector)
        if len(vectors) % 1000 == 0:
            print(len(vectors), round(perf_counter()-start, 2), flush=True)
    OUT.mkdir(parents=True, exist_ok=True)
    np.savez(OUT / 'e5.npz', keys=list(inputs), vectors=vectors)
    stats['elapsedS'] = perf_counter()-start
    (OUT / 'e5.json').write_text(json.dumps(stats), encoding='utf-8')
    print(stats['elapsedS'], {r: (len(stats[r]['tokens']), max(stats[r]['tokens']),
          sum(n > 512 for n in stats[r]['tokens'])) for r in ('query', 'passage')})


if __name__ == '__main__':
    main()
