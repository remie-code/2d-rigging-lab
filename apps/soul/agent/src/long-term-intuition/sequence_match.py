"""CPU 40/60 comparison against a single immutable diary projection."""
from time import perf_counter

import numpy as np

from diary_index import digest, validate


class SequenceMatch:
    def __init__(self, index):
        self.encoder = index.encoder
        self.scope = None
        self.cache = {}
        self.fragments = list(index.fragments.values())
        if not self.fragments:
            return
        # Longest first: the active paths for column j form a contiguous prefix.
        self.fragments.sort(key=lambda f: -len(f.keys))
        # A sentence may occur in six overlapping windows and at unrelated
        # positions. Compute its dot products only once, retaining position order.
        rows = {key: i for i, key in enumerate(index.vectors)}
        self.points = np.stack(list(index.vectors.values()))
        self.steps = np.array([len(f.keys) - 1 for f in self.fragments])
        self.columns = []
        for j in range(self.steps.max() + 1):
            active = self.fragments[:np.count_nonzero(self.steps >= j)]
            self.columns.append(np.array([rows[f.keys[j]] for f in active], dtype=np.int32))
        self.last = np.array([rows[f.keys[-1]] for f in self.fragments], dtype=np.int32)

    def similarities(self, query):
        sim = query @ self.points.T
        ends = (sim[0, self.columns[0]] + sim[-1, self.last]) / 2
        prev = np.full((len(self.columns), len(self.fragments)), np.inf)
        prev[0] = 0
        curr = np.full_like(prev, np.inf)
        for i in range(1, len(query)):
            curr[0] = np.inf
            for j, col in enumerate(self.columns[1:], 1):
                n = len(col)
                cost = 1 - (sim[i - 1, self.columns[j - 1][:n]] + sim[i, col]) / 2
                straight = np.minimum(prev[j, :n], curr[j - 1, :n])
                curr[j, :n] = cost + np.minimum(straight, prev[j - 1, :n] + cost)
            prev, curr = curr, prev
        path = prev[self.steps, np.arange(len(self.fragments))]
        local = 1 - path / (self.steps + len(query) - 1)
        return .4 * ends + .6 * local

    def rank(self, query):
        # Blend within a fragment before deduplicating. Standardize over all
        # experience maxima, not just the top 30 returned over the pipe.
        best = {}
        for f, similarity in zip(self.fragments, self.similarities(query), strict=True):
            if f.experienceId not in best or similarity > best[f.experienceId][0]:
                best[f.experienceId] = (float(similarity), f)
        values = np.array([value for value, _ in best.values()])
        mean = values[0] + np.mean(values - values[0])
        sd = np.sqrt(np.mean((values - mean) ** 2))
        candidates = [dict(experienceId=f.experienceId, revision=f.revision, fragmentId=f.fragmentId,
                           sentenceStart=f.sentenceStart, similarity=value, z=float((value - mean) / sd) if sd else 0)
                      for value, f in sorted(best.values(), key=lambda pair: -pair[0])[:30]]
        return candidates, bool(sd == 0)

    def match(self, scope, texts):
        if len(texts) < 2 or not all(isinstance(t, str) and t.strip() for t in texts):
            raise ValueError("invalid query")
        if not self.fragments:
            return dict(candidates=[], zeroVariance=False, encoded=0, reused=0, encodeMs=0, dtwMs=0)
        start = perf_counter()
        if self.scope != scope:
            self.scope, self.cache = scope, {}
        keys = [digest(t) for t in texts]
        missing = {k: t for k, t in zip(keys, texts) if k not in self.cache}
        if missing:
            device = self.encoder.device
            fresh = self.encoder.encode(list(missing.values()), query=True)
            if device != self.encoder.device and self.cache:
                self.cache = {}
                missing = dict(zip(keys, texts))
                fresh = self.encoder.encode(list(missing.values()), query=True)
            validate(fresh, len(missing), self.encoder.dim)
            self.cache.update(zip(missing, fresh, strict=True))
        self.cache = {k: self.cache[k] for k in keys}
        query = np.stack([self.cache[k] for k in keys])
        encoded = perf_counter()
        candidates, zero = self.rank(query)
        return dict(candidates=candidates, zeroVariance=zero, encoded=len(missing),
                    reused=len(keys) - len(missing), encodeMs=(encoded - start) * 1000,
                    dtwMs=(perf_counter() - encoded) * 1000)
