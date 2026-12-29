"""Embed only the original diary fragments with the existing local SigLIP 2."""
import hashlib
import json
import sys
from time import perf_counter
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'matching/vision'))
from embed import Encoder, MODEL, REVISION, read

OUT = ROOT / 'tmp/recall/embedding'


def main():
    start = perf_counter()
    with (MODEL / 'model.safetensors').open('rb') as f:
        if hashlib.file_digest(f, 'sha256').hexdigest() != '612923381c76ec5a9bed335d1c48827e3f2e506ac31b044b63b2031fadee6a0b':
            raise ValueError('Unexpected SigLIP weights')
    texts = {}
    for clip in read(ROOT / 'stimuli/clips.json'):
        past = read(OUT.parent / 'past' / (clip['clipId'] + '-cues.json'))
        for exp in past['experiences']:
            for text in exp['A']:
                texts[hashlib.sha256(text.encode()).hexdigest()] = text
    encoder = Encoder()
    loaded = perf_counter()
    vectors, sizes = encoder.texts(list(texts.values()))
    OUT.mkdir(parents=True, exist_ok=True)
    np.savez(OUT / 'diary.npz', keys=list(texts), vectors=vectors)
    stats = dict(revision=REVISION, device=encoder.device, dtype=str(encoder.dtype), texts=len(texts),
                 setupS=loaded-start, elapsedS=perf_counter()-start, **sizes)
    (OUT / 'vision.json').write_text(json.dumps(stats), encoding='utf-8')
    print(stats)


if __name__ == '__main__':
    main()
