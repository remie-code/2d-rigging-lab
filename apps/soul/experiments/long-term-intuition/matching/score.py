"""Score only the current snapshot. Calibration may be carried forward, never back."""
import json
import os
import subprocess
from collections import defaultdict
from time import perf_counter

os.environ['OPENBLAS_NUM_THREADS'] = '1'
import numpy as np
from embed import ROOT, OUT, key, read

GRAINS = ('moment', 'sequence', 'episode')
EARLIER = 'month-earlier'


def vectors(base):
    meta = read(base.with_suffix('.json'))
    ids = meta['ids']
    data = np.fromfile(base.with_suffix('.f32'), dtype='<f4').reshape((len(ids), meta['dim']))
    if len(set(ids)) != len(ids) or not np.allclose(np.linalg.norm(data, axis=1), 1, atol=0.001):
        raise ValueError('Duplicated or invalid vectors')
    return dict(zip(ids, data))


def distribution(raw):
    if not len(raw):
        return dict(mean=0, std=0)
    return dict(mean=float(np.mean(raw, dtype=np.float64)), std=float(np.std(raw, dtype=np.float64)))


def standardize(raw, stats):
    if not stats['std']:
        return np.zeros_like(raw)
    return (raw.astype(np.float64) - stats['mean']) / stats['std']


class WordIndex:
    def __init__(self, documents):
        self.postings = defaultdict(list)
        self.lengths = np.array([len(doc) for doc in documents])
        for i, doc in enumerate(documents):
            for word in doc:
                self.postings[word].append(i)

    def f1(self, query):
        counts = np.zeros(len(self.lengths))
        if query:
            for word in query:
                counts[self.postings.get(word, [])] += 1
            counts *= 2 / (self.lengths + len(query))
        return counts


def select(pool, scores, raw, components=None, lexical=False, limit=30):
    # Keep competing explanations of the same experience while reserving
    # space for distinct experiences. Ties stay in input order.
    groups = {}
    hits = []
    for i in np.argsort(-scores, kind='stable'):
        if lexical and raw[i] == 0:
            break
        e = pool[i]
        group = e['experienceId']
        if group not in groups and len(groups) == limit:
            continue
        if groups.get(group, 0) == 3:
            continue
        groups[group] = groups.get(group, 0) + 1
        hit = dict(id=e['id'], experienceId=group, score=float(scores[i]))
        if components is None:
            hit['raw'] = float(raw[i])
        else:
            hit['raw'] = {k: float(x[i]) for k, x in raw.items()}
            hit['z'] = {k: float(x[i]) for k, x in components.items()}
        hits.append(hit)
        if len(hits) == 3 * limit:
            break
    return hits


def fused(pool, raw, stats):
    z = {k: standardize(x, stats[k]) for k, x in raw.items()}
    return select(pool, 0.5 * (z['visual'] + z['semantic']), raw, z)


def latest_frame(time_ms, duration_ms):
    if not isinstance(time_ms, int) or not 0 <= time_ms < duration_ms:
        raise ValueError('Speech outside recording')
    return time_ms - time_ms % 1000


def match(pool, grain, manifest, words, e5, frames, images, baseline, older, costs):
    clip = manifest['clipId']
    lexical = WordIndex([words['passages'][e['id']] for e in pool])
    text = np.stack([e5[key('passage', e['text'])] for e in pool]) if pool else None
    visual = np.stack([images[e['id']] for e in pool]) if pool else None
    rows = []

    def record(method, ms, frame, index, raw):
        stats = distribution(raw)
        k = (method, grain, ms, index)
        if older:
            baseline[k] = stats
        scores = standardize(raw, stats)
        candidates = select(pool, scores, raw, lexical=method == 'lexical')
        rows.append(dict(method=method, grain=grain, timeMs=ms, frameMs=frame, speechIndex=index,
                         stats=stats, earlierStats=baseline[k], candidates=candidates))
        return stats, baseline[k]

    def cosine(matrix, query):
        return matrix @ query if pool else np.array([])

    pending = defaultdict(list)
    for index, s in enumerate(manifest['speech']):
        if s['speaker'] != 'you' or not 0 <= s['startMs'] < s['endMs'] <= s['availableMs']:
            raise ValueError('Premature or invalid speech')
        pending[latest_frame(s['availableMs'], manifest['durationMs'])].append((index, s))
    for frame in range(0, manifest['durationMs'], 1000):
        t = perf_counter()
        visual_raw = cosine(visual, frames[f'{clip}:{frame}'])
        vs, ve = record('visual', frame, frame, None, visual_raw)
        costs['visual'].append((perf_counter() - t) * 1000)
        for index, s in pending[frame]:
            ms = s['availableMs']
            t = perf_counter()
            record('lexical', ms, None, index, lexical.f1(words['queries'][clip][index]))
            costs['lexical'].append((perf_counter() - t) * 1000)
            t = perf_counter()
            semantic_raw = cosine(text, e5[key('query', s['text'])])
            ss, se = record('semantic', ms, None, index, semantic_raw)
            costs['semantic'].append((perf_counter() - t) * 1000)
            t = perf_counter()
            stats, earlier = dict(semantic=ss, visual=vs), dict(semantic=se, visual=ve)
            raw = dict(semantic=semantic_raw, visual=visual_raw)
            row = dict(method='combined', grain=grain, timeMs=ms, frameMs=frame, speechIndex=index,
                       stats=stats, earlierStats=earlier, candidates=fused(pool, raw, stats))
            if not older:
                row['earlierCandidates'] = fused(pool, raw, earlier)
            rows.append(row)
            costs['combined'].append((perf_counter() - t) * 1000)
    return rows


def snapshot(clip, snap):
    name = clip['clipId']
    folder = ROOT / 'tmp/memory' / name
    data = read(folder / (snap + '-experiences.json'))
    source = read(folder / (snap + '.json'))
    if (data['clipId'] != name or data['snapshot'] != snap or data['commit'] != source['commit']
            or source['broadcastDate'] != clip['broadcastDate'] or data['unavailable']):
        raise ValueError('Missing or inconsistent memory')
    valid = {(d['path'], d['blob'], d['date']) for d in source['documents']}
    for e in data['experiences']:
        if (e['path'], e['blob'], e['date']) not in valid or e['date'] >= source['cutoffExclusive'][:10]:
            raise ValueError('Unexpected diary source')
    return data


def main():
    start = perf_counter()
    subprocess.run(['node', 'matching/words.mjs'], cwd=ROOT, check=True)
    words = read(OUT / 'words.json')
    e5 = vectors(OUT / 'e5')
    frames = vectors(ROOT / 'tmp/vision/frames')
    images = vectors(ROOT / 'tmp/vision/texts')
    costs = defaultdict(list)
    prepare = perf_counter() - start
    for clip in read(ROOT / 'stimuli/clips.json'):
        baseline = {}
        name = clip['clipId']
        manifest = read(ROOT / 'tmp/stimuli' / name / 'manifest.json')
        if any(manifest[k] != value for k, value in clip.items()):
            raise ValueError('Unexpected stimulus')
        (OUT / name).mkdir(exist_ok=True)
        for snap in (EARLIER, 'previous-day'):
            data = snapshot(clip, snap)
            output = dict(clipId=name, snapshot=snap, commit=data['commit'], results=[])
            for grain in GRAINS:
                pool = [e for e in data['experiences'] if e['grain'] == grain]
                output['results'].extend(match(pool, grain, manifest, words, e5, frames, images,
                                               baseline, snap == EARLIER, costs))
            output['results'].sort(key=lambda r: r['timeMs'])
            target = OUT / name / (snap + '.json')
            target.write_text(json.dumps(output, separators=(',', ':'), allow_nan=False), encoding='utf-8')
            print(name, snap, len(output['results']), target.stat().st_size, flush=True)
    report = dict(prepareS=prepare, totalS=perf_counter() - start, timingsMs=costs)
    (OUT / 'costs.json').write_text(json.dumps(report), encoding='utf-8')
    print('seconds', report['totalS'])


if __name__ == '__main__':
    main()
