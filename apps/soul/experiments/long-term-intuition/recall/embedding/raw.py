"""Raw scores and zero-based offsets into the input arrays. No ranking here."""
import hashlib
import json
from time import perf_counter

import numpy as np

from semantic import KINDS, OUT, ROOT, clips, digest, key, read, reversed_query

VISION = ROOT / 'tmp/vision'


def lookup(keys, vectors):
    if len(keys) != len(vectors) or len(set(keys)) != len(keys):
        raise ValueError('Inconsistent vector keys')
    if not np.allclose(np.linalg.norm(vectors, axis=1), 1, atol=1e-5):
        raise ValueError('Invalid vector')
    return dict(zip(keys, vectors.astype(np.float64)))


def load(path):
    with np.load(path) as data:
        return lookup(data['keys'].tolist(), data['vectors'])


def select(experiences):
    kept, excluded = [], []
    seen = set()
    for row in experiences:
        uid = row['experienceId']
        if uid in seen:
            raise ValueError('Repeated experience ID')
        seen.add(uid)
        absent = [k for k in 'ABCD' if not row[k]]
        if absent:
            excluded.append(dict(experienceId=uid, missing=absent, reasons=row.get('missing', {})))
        else:
            kept.append(row)
    return kept, excluded


def bank(rows, kind, vectors, make_key):
    keys = [make_key(s) for row in rows for s in row[kind]]
    starts = np.cumsum([0] + [len(row[kind]) for row in rows])
    return np.stack([vectors[k] for k in keys]), starts


def best(scores, starts):
    # Most experiences have one cue. Fixed ordering makes ties reproducible.
    idx = starts[:-1].copy()
    for i in np.flatnonzero(np.diff(starts) > 1):
        idx[i] += np.argmax(scores[starts[i]:starts[i+1]])
    return idx, (idx - starts[:-1]).tolist()


def semantic_scores(query, passages):
    result = {}
    for kind, (matrix, starts) in passages.items():
        scores = np.einsum('ij,j->i', matrix, query)
        indices, offsets = best(scores, starts)
        result[kind] = [dict(raw=raw, index=index) for raw, index in zip(scores[indices].tolist(), offsets)]
    return result


def visual_scores(screen, now, clip, frames, originals):
    if screen['missing']:
        return None
    start, end = screen['fromMs'], screen['endMs']
    if not (now-30000 < start < end <= now and start >= 0 and end-start == 1000):
        raise ValueError('Invalid frame times')
    a, b = (frames[f'{clip}:{t}'] for t in (start, end))
    change = 1 - np.dot(a, b)/(np.linalg.norm(a)*np.linalg.norm(b))
    if not np.isclose(change, screen['change'], atol=1e-10, rtol=0):
        raise ValueError('Incorrect pair or stale frames')
    matrix, starts = originals
    before, after = (np.einsum('ij,j->i', matrix, v) for v in (a, b))
    indices, offsets = best(after-before, starts)
    return [dict(before=x, after=y, index=i)
            for x, y, i in zip(before[indices].tolist(), after[indices].tolist(), offsets)]


def score_point(point, clip, vectors, passages, frames, originals):
    now = point['availableMs']
    semantic, order = {}, {}
    for kind in KINDS:
        row = point['inputs'][kind]
        if any(e['availableMs'] > now for e in row['events']):
            raise ValueError('Future speech')
        query = vectors[key('query', row['text'])]
        semantic[kind] = semantic_scores(query, passages)
        if len(row['events']) > 1:
            alternate = vectors[key('query', reversed_query(row))]
            reverse = semantic_scores(alternate, passages)
            changed = {}
            for source in 'ABCD':
                tops = [int(np.argmax([r['raw'] for r in s[source]])) for s in (semantic[kind], reverse)]
                changed[source] = tops[0] != tops[1]
            order[kind] = dict(cosine=float(query @ alternate), topChanged=changed)
    screen, = [e for e in point['inputs']['IV']['events'] if e['speaker'] == 'screen']
    visual = visual_scores(screen, now, clip, frames, originals)
    return dict(pointId=point['pointId'], availableMs=now, semantic=semantic, visual=visual,
                change=screen['change'], fromMs=screen['fromMs'], endMs=screen['endMs'], order=order)


def main():
    started = perf_counter()
    vectors, diary = load(OUT / 'e5.npz'), load(OUT / 'diary.npz')
    meta = read(VISION / 'frames.json')
    frames = lookup(meta['ids'], np.fromfile(VISION / 'frames.f32', '<f4').reshape(-1, meta['dim']))
    assets = {path.name: digest(path) for path in (VISION / 'frames.json', VISION / 'frames.f32',
                                                  OUT / 'e5.npz', OUT / 'diary.npz')}
    stats = {kind: [] for kind in ('II', 'III')}
    for past, present, hashes in clips():
        clip = past['clipId']
        rows, excluded = select(past['experiences'])
        passages = {k: bank(rows, k, vectors, lambda s: key('passage', s)) for k in 'ABCD'}
        originals = bank(rows, 'A', diary, lambda s: hashlib.sha256(s.encode()).hexdigest())
        points = [score_point(point, clip, vectors, passages, frames, originals) for point in present['points']]
        for point in points:
            for k, value in point['order'].items():
                stats[k].append(value)
        result = dict(schemaVersion=1, clipId=clip, version=past['version'], hashes=hashes, assets=assets,
                      experienceIds=[e['experienceId'] for e in rows], excluded=excluded, points=points)
        path = OUT / f'{clip}.json'
        temp = path.with_suffix('.tmp')
        temp.write_text(json.dumps(result, allow_nan=False, separators=(',', ':')), encoding='utf-8')
        temp.replace(path)
        print(clip, len(points), len(rows), len(excluded), flush=True)
    for kind, rows in stats.items():
        if rows:
            print(kind, len(rows), 'median cosine', np.median([r['cosine'] for r in rows]),
                  'top changes', {k: sum(r['topChanged'][k] for r in rows) for k in 'ABCD'})
    print('elapsed', perf_counter()-started)


if __name__ == '__main__':
    main()
