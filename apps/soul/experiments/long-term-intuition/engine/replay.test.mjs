import { test } from 'node:test'
import assert from 'node:assert/strict'
import { comparePair, replay, strength, SCALES } from './replay.mjs'

const hit = (id, score = 4, experienceId = id) => ({ id, experienceId, raw: 0.85, score })
const row = (timeMs, candidates = [hit('a')], speechKey = 0) => ({
  method: 'semantic', grain: 'moment', timeMs, candidates, zeroVariance: false,
  speechIndex: timeMs, speechKey, frameKey: null, frameMs: null,
})
const pair = (a, b) => ({
  basis: 'snapshot', method: 'semantic', grain: 'moment',
  earlier: { clipId: 'clip', snapshot: 'month-earlier', commit: 'old', rows: a },
  recent: { clipId: 'clip', snapshot: 'previous-day', commit: 'new', rows: b },
})
const permissive = { sensitivity: 1, minIntervalMs: 0 }

test('every method has a monotone positive scale and zero cannot pass at maximum sensitivity', () => {
  for (const [method, scale] of Object.entries(SCALES)) {
    assert.equal(strength(method, -1), 0)
    assert.equal(strength(method, scale), 0.5)
    assert.ok(strength(method, scale * 2) > 0.5)
    assert.equal(strength(method, Number.MAX_VALUE), 1)
  }
  const { events } = replay([
    { ...row(0, []), zeroVariance: true }, { ...row(1), zeroVariance: true }, row(2, [hit('a', 0)]),
  ], permissive)
  assert.deepEqual(events.map(e => e.reason), ['no-candidates', 'zero-variance', 'below-threshold'])
  assert.equal(events[1].skipped[0].score, 0)
})

test('distinct experiences cross the threshold, retellings do not and raw evidence is retained', () => {
  const same = [hit('a'), hit('retelling', 4, 'a')]
  const rows = [row(0, same), row(1, [...same, hit('b')])]
  const initial = structuredClone(rows)
  const { events } = replay(rows)
  assert.equal(events[0].score, 0.5)
  assert.equal(events[0].accepted, false)
  assert.equal(events[1].score, 0.625)
  assert.equal(events[1].accepted, true)
  assert.equal(events[1].contributors[0].standardScore, 4)
  assert.equal(events[1].contributors[0].raw, 0.85)
  assert.equal(events[1].skipped[0].duplicateOf, 'a')
  assert.equal(replay(rows, { mode: 'strongest' }).summary.accepted, 0)
  assert.deepEqual(rows, initial)
})

test('only accepted contributions count, previous time zero survives, and recovery respects half-life', () => {
  const rows = [row(0), row(30_000, [hit('retelling', 4, 'a')]), row(60_000)]
  const { events } = replay(rows, { sensitivity: 0.6 })
  assert.deepEqual(events.map(e => e.reason), ['accepted', 'habituation', 'accepted'])
  assert.equal(events[1].contributors[0].penalty, 0.375)
  assert.equal(events[2].contributors[0].penalty, 0.1875)
  assert.equal(events[2].contributors[0].lastExposureMs, 0)
  assert.equal(replay(rows, { sensitivity: 0.6, habituation: 0 }).summary.accepted, 3)
  assert.equal(replay(rows, { sensitivity: 0.6, halfLifeMs: 60_000 }).summary.accepted, 1)
})

test('habituation is specific to stimulus and experience and can change which candidate leads', () => {
  const rows = [row(0, [hit('a'), hit('b', 3.9)]), row(1, [hit('a'), hit('b', 3.9)]), row(2, [hit('a')], 2)]
  const { events } = replay(rows, { ...permissive, mode: 'strongest' })
  assert.deepEqual(events.map(e => e.contributors[0].id), ['a', 'b', 'a'])
  assert.equal(events[1].skipped[0].lastExposureMs, 0)
  assert.equal(events[1].contributors[0].lastExposureMs, null)
  assert.equal(events[2].contributors[0].lastExposureMs, null)
  const overlap = replay(rows, permissive)
  assert.equal(overlap.events[1].contributors[1].lastExposureMs, 0)
})

test('combined requires both keys to match, visual repeats only within a frame run', () => {
  const rows = [0, 1000, 2000, 3000].map((time, i) => ({
    ...row(time, [hit('a')], i < 3 ? 0 : 3), method: 'combined', frameMs: time, frameKey: i < 2 ? 0 : 2000,
  }))
  const last = input => replay(input, permissive).events.map(e => e.contributors[0].lastExposureMs)
  assert.deepEqual(last(rows), [null, 0, null, null])
  assert.deepEqual(last(rows.map(r => ({ ...r, method: 'visual', speechIndex: null, speechKey: null }))),
    [null, 0, null, 2000])
})

test('minimum gap includes its boundary and skips never reset the clock or introduce exposure', () => {
  const rows = [row(0), row(9999, [hit('b')]), row(10_000, [hit('b')]), row(30_000)]
  const { events, summary } = replay(rows, { sensitivity: 1 })
  assert.deepEqual(events.map(e => e.reason), ['accepted', 'interval', 'accepted', 'accepted'])
  assert.equal(events[2].contributors[0].lastExposureMs, null)
  assert.equal(summary.minGapMs, 10_000)
  assert.equal(summary.gapsUnder10s, 0)
  assert.equal(summary.peak30s, 2)
  const faster = replay(rows, permissive)
  assert.equal(faster.summary.gapsUnder10s, 2)
  assert.equal(faster.summary.peak30s, 3)
})

test('paired runs preserve observation times and distinguish new, lost, changed and shared events', () => {
  const rows = ids => ids.map((id, i) => row(i * 100, id ? [hit(id)] : []))
  const a = rows(['a', 'b', '', 'c', ''])
  const b = rows(['a', '', 'd', 'e', ''])
  const result = comparePair(pair(a, b), permissive)
  assert.deepEqual(result.totals, { both: 2, earlierOnly: 1, recentOnly: 1, neither: 1 })
  assert.deepEqual(result.comparison.map(c => c.sameExperience), [true, null, null, false, null])
  assert.equal(result.earlier.commit, 'old')
  assert.equal(result.recent.events[0].contributors[0].lastExposureMs, null)
  assert.deepEqual(result.earlier.events, comparePair(pair(a, a), permissive).earlier.events)
  assert.deepEqual(result.recent.events.slice(0, 2), replay(b.slice(0, 2), permissive).events)
  assert.equal(replay([]).summary.observed, 0)
  assert.equal(replay([row(0), row(200_000)]).events.length, 2)
})

test('invalid settings, unaligned snapshots, mixed sources, future keys and malformed scores fail closed', () => {
  for (const bad of [{ sensitivity: NaN }, { habituation: -0.1 }, { minIntervalMs: -1 }, { halfLifeMs: 0 },
    { mode: 'unknown' }, { limit: 0 }]) assert.throws(() => replay([], bad))
  assert.throws(() => comparePair(pair([], [row(1)])))
  assert.throws(() => comparePair(pair([row(1)], [row(2)])))
  const swapped = pair([], [])
  swapped.earlier.snapshot = 'previous-day'
  assert.throws(() => comparePair(swapped))
  for (const bad of [row(0), row(1, [hit('a', Infinity)]), row(1, [], 2), { ...row(1), grain: 'episode' },
    { ...row(1), method: 'lexical' }]) assert.throws(() => replay([row(1), bad]))
  assert.throws(() => replay([{ ...row(1), method: 'combined', frameKey: 0, frameMs: 2 }]))
})
