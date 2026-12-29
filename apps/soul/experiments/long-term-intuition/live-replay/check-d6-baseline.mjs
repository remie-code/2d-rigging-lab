// Offline reference for the 12/26 experiment. Never import or patch the live matcher.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

function fixture(name, expected) {
  const bytes = readFileSync(new URL(`../tmp/span/${name}.json`, import.meta.url));
  assert.equal(createHash("sha256").update(bytes).digest("hex"), expected, name);
  return JSON.parse(bytes);
}

const { us, tests } = fixture("inputs", "67da28d9236b35cbc3d7a070c65b0f7ceac5c55d79b6b9378228546fc9041534");
const raw = fixture("d6raw", "9c6a9a53a944d3807da1cece576b8422bca4b57176442fe16087a8f89f09fd8c");
const saved = fixture("d6data", "06afd23035cf2f100df357a68b53e32d409fceee8a979c22cb24b47a597a1da2");
assert.equal(us.length, 1959);
assert.equal(new Set(us.map(u => u.appendedAtMs)).size, 585);
assert.equal(raw.docs.length, 10056);
const common = us.flatMap(({ appendedAtMs, seq }, i) => {
  assert.equal(seq, i);
  return i >= 7 && appendedAtMs - us[i - 7].appendedAtMs < 120000 ? [i] : [];
});
assert.equal(common.length, 1726);
assert.deepEqual(common, raw.common);
assert.deepEqual(common, saved.common);
assert.deepEqual(tests.map(t => t.length), [5, 5, 5, 5, 5]);
assert.ok(tests.every((t, i) => t.every((s, j) => s === saved.tests[i][j])));
assert.deepEqual(saved.bath.map(t => [+t.score.toFixed(4), t.rank]),
  [[.7222, 1], [.6231, 1], [.8730, 23], [.6948, 2], [.5658, 7]]);

function combine([{ score: a }, { score: b }, { score: c }]) {
  return a + (1 - a) * b / 2 + (1 - a) * c / 4;
}

// Reproduce the legacy top-30 replay. Only the exact contributing IDs habituate.
function verify(n, threshold) {
  const key = `${n}_${threshold}`;
  const [ids, z] = raw.out[n];
  const last = new Map();
  let acceptedSeq = -1, acceptedAt = -Infinity, passes = 0, hits = 0;
  for (const [j, seq] of common.entries()) {
    const { appendedAtMs: time, speaker } = us[seq];
    const ranked = ids[j].map((id, i) => ({ id, score: z[j][i] <= 0 ? 0 : 1 / (1 + (4 / z[j][i]) ** 4) }));
    const before = combine(ranked);
    for (const r of ranked) {
      if (last.has(r.id)) r.score *= 1 - .75 * 2 ** (-(time - last.get(r.id)) / 30000);
    }
    ranked.sort((a, b) => b.score - a.score);
    const after = combine(ranked);
    const self = speaker === "soul" &&
      !us.slice(seq - n + 1, seq + 1).some(u => u.seq > acceptedSeq && u.speaker !== "soul");
    const reason = self ? "self-loop" : before < threshold / 100 ? "below-threshold" :
      after < threshold / 100 ? "habituation" : time - acceptedAt < 10000 ? "interval" : "accepted";
    if (before >= threshold / 100) passes++;
    if (reason === "accepted") {
      hits++;
      acceptedSeq = seq;
      acceptedAt = time;
      for (const { id } of ranked.slice(0, 3)) last.set(id, time);
    }
    assert.deepEqual([before, after, reason, ranked[0].id], saved.R[key][j], `${key} @ ${seq}`);
  }
  assert.deepEqual([passes, hits], saved.S[key]);
}

for (const n of [5, 6, 7, 8]) {
  for (const t of [60, 65, 70, 72, 75, 80]) verify(n, t);
}
assert.deepEqual(saved.S["8_70"], [265, 182]);
console.log("12/26 D6 baseline verified: 24 × 1,726 decisions, 8 @ 0.70 = 265 passes / 182 accepted");
