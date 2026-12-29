"""CPU replay benchmark. Consume local vectors without rebuilding any input."""
from collections import Counter, defaultdict
import ctypes
import json
from pathlib import Path
import subprocess
import sys
from time import perf_counter

from score import EARLIER, GRAINS, ROOT, OUT, match, np, read, snapshot, vectors


def peak_working_set():
    # Windows PROCESS_MEMORY_COUNTERS. Measure only this fresh Python worker.
    if sys.platform != 'win32':
        return None
    size = ctypes.c_size_t

    class Counters(ctypes.Structure):
        _fields_ = [('cb', ctypes.c_uint32), ('faults', ctypes.c_uint32),
                    ('peak', size), ('other', size * 7)]

    counters = Counters()
    counters.cb = ctypes.sizeof(counters)
    # Pseudo-handle for the current process.
    if not ctypes.windll.psapi.GetProcessMemoryInfo(ctypes.c_void_p(-1), ctypes.byref(counters), counters.cb):
        raise ctypes.WinError()
    return counters.peak


def replicate(pool, words, images, factor):
    """Keep semantic text, unit vectors and within-copy grouping unchanged."""
    if factor not in (1, 2, 4):
        raise ValueError('Unknown growth condition')
    out = list(pool)
    for copy in range(1, factor):
        for item in pool:
            name = f"{copy}/{item['id']}"
            words['passages'][name] = words['passages'][item['id']]
            images[name] = images[item['id']]
            out.append(dict(item, id=name, experienceId=f"{copy}/{item['experienceId']}"))
    return out


def worker(clip, snap, factor):
    started = perf_counter()
    name = clip['clipId']
    data = snapshot(clip, snap)
    manifest = read(ROOT / 'tmp/stimuli' / name / 'manifest.json')
    words = read(OUT / 'words.json')
    e5 = vectors(OUT / 'e5')
    images = vectors(ROOT / 'tmp/vision/texts')
    frames = vectors(ROOT / 'tmp/vision/frames')
    result = dict(clipId=name, snapshot=snap, factor=factor, commit=data['commit'],
                  loadMs=(perf_counter() - started) * 1000, grains={})
    for grain in GRAINS:
        pool = replicate([e for e in data['experiences'] if e['grain'] == grain], words, images, factor)
        costs = defaultdict(list)
        start = perf_counter()
        # Every trial gets a single calibration based on its own data. The
        # older=True parameter fills that baseline on the fly inside match.
        rows = match(pool, grain, manifest, words, e5, frames, images, {}, True, costs)
        elapsed = (perf_counter() - start) * 1000
        count = Counter(r['method'] for r in rows)
        expected = len(manifest['speech'])
        if count != dict(visual=300, semantic=expected, lexical=expected, combined=expected):
            raise ValueError('Unexpected stimulus count')
        if any(len(costs[method]) != n for method, n in count.items()):
            raise ValueError('Incomplete measurement')
        result['grains'][grain] = dict(
            entries=len(pool), matrixBytes=len(pool) * (next(iter(e5.values())).nbytes + next(iter(images.values())).nbytes),
            elapsedMs=elapsed, timingsMs=costs, candidates=sum(len(r['candidates']) for r in rows))
        del rows
    result['peakWorkingSetBytes'] = peak_working_set()
    return result


def summary(values):
    return [round(float(v), 3) for v in np.percentile(values, [50, 95])]


def main():
    trials = []
    clips = read(ROOT / 'stimuli/clips.json')
    settings = [(c, s, 1) for c in clips for s in [EARLIER, 'previous-day']]
    largest = max(clips, key=lambda c: len(snapshot(c, 'previous-day')['experiences']))
    settings.extend((largest, 'previous-day', factor) for factor in [2, 4])
    for clip, snap, factor in settings:
        args = [sys.executable, '-B', str(Path(__file__).resolve()), clip['clipId'], snap, str(factor)]
        data = json.loads(subprocess.check_output(args))
        trials.append(data)
        moment = data['grains']['moment']
        print(clip['clipId'], snap, factor, moment['entries'],
              {k: summary(v) for k, v in moment['timingsMs'].items()}, data['peakWorkingSetBytes'], flush=True)
    report = dict(python=sys.version.split()[0], numpy=np.__version__, trials=trials)
    (OUT / 'wave-5-b-cpu.json').write_text(json.dumps(report, allow_nan=False), encoding='utf-8')


if __name__ == '__main__':
    if len(sys.argv) == 1:
        main()
    else:
        clip = next(c for c in read(ROOT / 'stimuli/clips.json') if c['clipId'] == sys.argv[1])
        print(json.dumps(worker(clip, sys.argv[2], int(sys.argv[3])), allow_nan=False))
