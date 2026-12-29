"""Check saved CPU/control trials against the six source revisions without inference."""
from collections import Counter
from math import isfinite
from measure import EARLIER, GRAINS, OUT, ROOT, read, snapshot, summary


def durations(values, count):
    assert len(values) == count and all(isfinite(v) and v >= 0 for v in values)


clips = {c['clipId']: c for c in read(ROOT / 'stimuli/clips.json')}
methods = ['lexical', 'semantic', 'visual', 'combined']
sizes = {name: len(read(ROOT / 'tmp/stimuli' / name / 'manifest.json')['speech']) for name in clips}
cpu = read(OUT / 'wave-5-b-cpu.json')
expected = {(name, snap, 1) for name in clips for snap in [EARLIER, 'previous-day']}
expected.update(('arknights', 'previous-day', factor) for factor in (2, 4))
real = 0
for trial in cpu['trials']:
    name, snap, factor = trial['clipId'], trial['snapshot'], trial['factor']
    expected.remove((name, snap, factor))
    data = snapshot(clips[name], snap)
    saved = read(OUT / name / (snap + '.json'))
    assert trial['commit'] == saved['commit'] == data['commit']
    assert set(trial['grains']) == set(GRAINS)
    counts = Counter(e['grain'] for e in data['experiences'])
    for grain, result in trial['grains'].items():
        assert result['entries'] == counts[grain] * factor
        assert result['matrixBytes'] == result['entries'] * (384 + 768) * 4
        assert result['elapsedMs'] >= sum(sum(v) for v in result['timingsMs'].values())
        for method in methods:
            durations(result['timingsMs'][method], 300 if method == 'visual' else sizes[name])
        if factor == 1:
            rows = [row for row in saved['results'] if row['grain'] == grain]
            assert result['candidates'] == sum(len(row['candidates']) for row in rows)
            real += len(rows)
    moment = trial['grains']['moment']
    print(name, snap, factor, moment['entries'], {m: summary(v) for m, v in moment['timingsMs'].items()})
assert not expected and real == 6642

control = read(OUT / 'wave-5-b-control.json')
assert control['grain'] == 'moment' and control['basis'] == EARLIER
expected = {(name, method) for name in clips for method in methods}
for row in control['results']:
    name, method = row['clipId'], row['method']
    expected.remove((name, method))
    assert row['rowsPerSide'] == (300 if method == 'visual' else sizes[name])
    durations(row['timingsMs'], 30)
    values = sorted(row['timingsMs'])
    print(name, method, round(values[14], 3), round(values[28], 3))
assert not expected
print('OK', real, 'observations, 8 CPU trials, 12 control conditions')
