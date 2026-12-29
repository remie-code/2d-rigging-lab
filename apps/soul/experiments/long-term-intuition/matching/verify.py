"""Cross-check real output with the selected diary revision and original vectors."""
from collections import Counter
from math import isclose
from score import EARLIER, GRAINS, OUT, ROOT, key, np, read, snapshot, vectors


def verify_ranked(candidates, pool, positions, score, raw):
    counts = Counter()
    previous = float('inf')
    for c in candidates:
        i = positions[c['id']]
        assert c['experienceId'] == pool[i]['experienceId']
        assert c['score'] <= previous and isclose(c['score'], score[i], abs_tol=1e-5)
        previous = c['score']
        counts[c['experienceId']] += 1
        if isinstance(raw, dict):
            for k in raw:
                assert isclose(c['raw'][k], raw[k][i], abs_tol=1e-6)
            assert isclose(c['score'], sum(c['z'].values()) / 2, abs_tol=1e-6)
        else:
            assert isclose(c['raw'], raw[i], abs_tol=1e-6)
    assert len(counts) <= 30 and max(counts.values(), default=0) <= 3
    if candidates:
        assert isclose(candidates[0]['score'], max(score), abs_tol=1e-5)


def check():
    words = read(OUT / 'words.json')
    e5 = vectors(OUT / 'e5')
    frames = vectors(ROOT / 'tmp/vision/frames')
    images = vectors(ROOT / 'tmp/vision/texts')
    summary = Counter()
    for clip in read(ROOT / 'stimuli/clips.json'):
        name = clip['clipId']
        speech = read(ROOT / 'tmp/stimuli' / name / 'manifest.json')['speech']
        earlier = {}
        for snap in (EARLIER, 'previous-day'):
            data = snapshot(clip, snap)
            results = read(OUT / name / (snap + '.json'))
            assert (results['clipId'], results['snapshot'], results['commit']) == (name, snap, data['commit'])
            assert len(results['results']) == len(GRAINS) * (300 + 3 * len(speech))
            for grain in GRAINS:
                pool = [e for e in data['experiences'] if e['grain'] == grain]
                positions = {e['id']: i for i, e in enumerate(pool)}
                text = np.stack([e5[key('passage', e['text'])] for e in pool])
                visual = np.stack([images[e['id']] for e in pool])
                docs = [set(words['passages'][e['id']]) for e in pool]
                expected = {('visual', t, None) for t in range(0, 300000, 1000)}
                expected.update((mode, s['availableMs'], i) for i, s in enumerate(speech)
                                for mode in ('lexical', 'semantic', 'combined'))
                for row in results['results']:
                    if row['grain'] != grain:
                        continue
                    mode, t, idx = row['method'], row['timeMs'], row['speechIndex']
                    expected.remove((mode, t, idx))
                    if mode in ('visual', 'combined'):
                        assert row['frameMs'] == t // 1000 * 1000
                        vs = visual @ frames[f"{name}:{row['frameMs']}"]
                    else:
                        assert row['frameMs'] is None
                    if mode in ('semantic', 'combined'):
                        ss = text @ e5[key('query', speech[idx]['text'])]
                    if mode == 'lexical':
                        q = set(words['queries'][name][idx])
                        raw = np.array([2 * len(d & q) / max(1, len(d) + len(q)) for d in docs])
                    elif mode == 'combined':
                        raw = dict(semantic=ss, visual=vs)
                    else:
                        raw = ss if mode == 'semantic' else vs
                    k = (mode, grain, t, idx)
                    if snap == EARLIER:
                        earlier[k] = row['stats']
                    assert row['earlierStats'] == earlier[k]
                    for component, values in (raw.items() if mode == 'combined' else [(None, raw)]):
                        stats = row['stats'][component] if component else row['stats']
                        assert isclose(stats['mean'], np.mean(values, dtype=np.float64), abs_tol=1e-7)
                        assert isclose(stats['std'], np.std(values, dtype=np.float64), abs_tol=1e-7)
                    for basis in ('stats', 'earlierStats') if mode == 'combined' and snap != EARLIER else ('stats',):
                        stats = row[basis]

                        def z(v, s):
                            return (v.astype(float) - s['mean']) / s['std'] if s['std'] else np.zeros_like(v)

                        score = (sum(z(v, stats[k]) for k, v in raw.items()) / 2
                                 if mode == 'combined' else z(raw, stats))
                        hits = row['candidates' if basis == 'stats' else 'earlierCandidates']
                        if not hits:
                            assert mode == 'lexical' and not raw.any()
                            summary['empty'] += 1
                        verify_ranked(hits, pool, positions, score, raw)
                        if basis == 'earlierStats' and hits[0]['id'] != row['candidates'][0]['id']:
                            summary['changedFirst'] += 1
                    summary[mode] += 1
                assert not expected
            print(name, snap, 'ok')
    print(summary)


if __name__ == '__main__':
    check()
