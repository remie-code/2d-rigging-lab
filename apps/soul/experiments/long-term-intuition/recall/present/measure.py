"""CPU replay per observation, without a cache of current queries or raw scores."""
import hashlib
import json
from pathlib import Path
import sys
from time import perf_counter

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'embedding'))
from raw import VISION, bank, load, lookup, select, semantic_scores, visual_scores
from semantic import KINDS, OUT, clips, encode, key, load_model, read


def measured(fn, *args):
    start = perf_counter()
    result = fn(*args)
    return result, (perf_counter() - start) * 1000


def run():
    (session, vocab), setup = measured(load_model)
    # Validate model readiness before the replay, without using a test query.
    encode(session, vocab, 'query', '準備')
    vectors, diary = load(OUT / 'e5.npz'), load(OUT / 'diary.npz')
    meta = read(VISION / 'frames.json')
    frames = lookup(meta['ids'], np.fromfile(VISION / 'frames.f32', '<f4').reshape(-1, meta['dim']))
    results = []
    for past, present, hashes in clips():
        clip = past['clipId']
        saved = read(OUT / f'{clip}.json')
        if saved['hashes'] != hashes:
            raise ValueError('Stale scores')
        rows, _ = select(past['experiences'])
        passages = {k: bank(rows, k, vectors, lambda s: key('passage', s)) for k in 'ABCD'}
        originals = bank(rows, 'A', diary, lambda s: hashlib.sha256(s.encode()).hexdigest())
        for point, expected in zip(present['points'], saved['points'], strict=True):
            now = point['availableMs']
            if point['pointId'] != expected['pointId'] or now != expected['availableMs']:
                raise ValueError('Wrong point')
            times = {}
            for kind in KINDS:
                # Deliberately recompute even when I/II or II/III are identical.
                text = point['inputs'][kind]['text']
                (query, _), times['encode' + kind] = measured(encode, session, vocab, 'query', text)
                scores, times['scores' + kind] = measured(semantic_scores, query.astype(np.float64), passages)
                if scores != expected['semantic'][kind]:
                    raise ValueError('Semantic scores differ')
            screen, = [e for e in point['inputs']['IV']['events'] if e['speaker'] == 'screen']
            visual, times['visual'] = measured(visual_scores, screen, now, clip, frames, originals)
            if visual != expected['visual']:
                raise ValueError('Visual scores differ')
            times['total'] = sum(times.values())
            results.append(dict(pointId=point['pointId'], availableMs=now, times=times))
    path = OUT.parent / 'present' / 'cpu-times.json'
    path.write_text(json.dumps(dict(modelSetupMs=setup, points=results), allow_nan=False), encoding='utf-8')
    print(f'{len(results)} points, {len(results) * len(KINDS)} queries, raw scores verified')


if __name__ == '__main__':
    run()
