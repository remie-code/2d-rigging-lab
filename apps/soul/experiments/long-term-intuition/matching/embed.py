"""Local E5 preparation. Only fixed, public model files are needed."""
import hashlib
import json
import sys
from pathlib import Path
from time import perf_counter

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'tmp/matching'
sys.path.insert(0, str(OUT / 'deps'))


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def key(role, text):
    return hashlib.sha256((role + ': ' + text).encode()).hexdigest()


def texts():
    for clip in read(ROOT / 'stimuli/clips.json'):
        name = clip['clipId']
        m = read(ROOT / 'tmp/stimuli' / name / 'manifest.json')
        for s in m['speech']:
            if s['speaker'] != 'you':
                raise ValueError('Unexpected speaker')
            yield 'query', s['text']
        for snap in ('month-earlier', 'previous-day'):
            memory = read(ROOT / 'tmp/memory' / name / (snap + '-experiences.json'))
            for e in memory['experiences']:
                yield 'passage', e['text']


def main():
    start = perf_counter()
    import onnxruntime as ort
    from tokenizers import Tokenizer
    model = OUT / 'model/model_quantized.onnx'
    vocab = OUT / 'model/tokenizer.json'
    for path, expected in [(model, 'f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193'),
                           (vocab, '0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39')]:
        if hashlib.sha256(path.read_bytes()).hexdigest() != expected:
            raise ValueError('Unexpected model version')
    vocab = Tokenizer.from_file(str(vocab))
    vocab.no_padding()
    vocab.no_truncation()
    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    options.inter_op_num_threads = 1
    session = ort.InferenceSession(str(model), options, providers=['CPUExecutionProvider'])
    setup = perf_counter() - start
    items = {key(role, text): (role, text) for role, text in texts()}
    print('E5 inputs', len(items), flush=True)
    stats = {'query': [], 'passage': []}
    lengths = {}
    # Dynamic quantization can couple rows in a batch. Run one passage or
    # utterance at a time so later text cannot affect an earlier embedding.
    with (OUT / 'e5.f32').open('wb') as file:
        for i, (digest, (role, text)) in enumerate(items.items()):
            t = perf_counter()
            tokens = vocab.encode(role + ': ' + text).ids
            lengths[digest] = len(tokens)
            if len(tokens) > 512:
                tokens = tokens[:511] + tokens[-1:]
            ids = np.array([tokens], dtype=np.int64)
            hidden = session.run(None, {'input_ids': ids, 'attention_mask': np.ones_like(ids),
                                        'token_type_ids': np.zeros_like(ids)})[0]
            vector = hidden[0].mean(axis=0)
            vector /= np.linalg.norm(vector)
            file.write(vector.astype('<f4').tobytes())
            stats[role].append((perf_counter() - t) * 1000)
            if i % 2000 == 1999:
                print('encoded', i + 1, round(perf_counter() - start, 2), 's', flush=True)
    meta = dict(ids=list(items), dim=384, tokenCounts=lengths, timingsMs=stats,
                setupS=setup, totalS=perf_counter() - start)
    (OUT / 'e5.json').write_text(json.dumps(meta), encoding='utf-8')
    print('seconds', meta['totalS'], 'truncated', sum(n > 512 for n in lengths.values()))


if __name__ == '__main__':
    main()
