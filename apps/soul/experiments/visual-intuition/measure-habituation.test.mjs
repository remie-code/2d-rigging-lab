import test from 'node:test'
import assert from 'node:assert/strict'
import { config, masked, selectEvents } from './detector.mjs'
import { inspectGroup, lookupStats, measure, periodStats } from './measure-habituation.mjs'

function recording(entries) {
  const frames = Array.from({ length: 3000 }, () => ({ status: 'ready', scores: Array(144).fill(0) }))
  for (const [tick, cell, value] of entries) frames[tick].scores[cell] = value
  const analysis = { config, masked, frames }
  analysis.events = selectEvents(analysis)
  return analysis
}

test('a decision using only ticks 0..1499 is counted in the first half, not the next trigger', () => {
  const r = measure(recording([[1480, 4, 5], [1499, 1, 4], [1500, 4, 5], [2981, 8, 4]]), 3)
  const { first, second, all } = r.conditions[1].byPeriod
  assert.deepEqual(first.counts, { raw: 2, confirmed: 1, retained: 1 })
  assert.deepEqual(second.counts, { raw: 2, confirmed: 1, retained: 1 })
  assert.deepEqual(all.rates, { raw: 0.8, confirmed: 0.4, retained: 0.4 })
  assert.deepEqual(r.acrossBoundary, [])
  assert.deepEqual(r.pending, { startTick: 2981, raw: 1 })
})

test('a group spanning the midpoint uses first-half history even when it is suppressed', () => {
  const a = recording([[10, 3, 4], [1490, 3, 4], [1520, 3, 4], [2980, 3, 4]])
  const snapshot = JSON.stringify(a)
  const result = measure(a, 3)
  assert.deepEqual(result.acrossBoundary, [1490])
  assert.equal(result.pending, null)
  assert.equal(result.conditions.length, 4)
  for (const { coefficient, byPeriod: { first, second, all } } of result.conditions) {
    assert.deepEqual(first.counts, { raw: 2, confirmed: 1, retained: 1 })
    assert.deepEqual(second.counts, { raw: 2, confirmed: 3, retained: coefficient === 1 ? 3 : 0 })
    assert.equal(second.lookups.historyAtLastLookup, 3)
    assert.equal(second.rates.confirmed, 1.2)
    assert.equal(all.lookups.bytesAdded, 4 * 17280)
    assert.equal(all.matched, 3)
  }
  assert.equal(JSON.stringify(a), snapshot)
})

test('missing context is still counted as confirmed, never added to searchable storage', () => {
  const r = measure(recording([[1, 1, 4]]), 3)
  const { all, second } = r.conditions[0].byPeriod
  assert.equal(all.counts.confirmed, 1)
  assert.equal(all.incomparable, 1)
  assert.equal(all.lookups.n, 0)
  assert.equal(all.lookups.bytesAdded, 0)
  assert.equal(second.lookups.meanMs, null)
  assert.equal(second.rates.retained, 0)
})

test('lookup costs use nearest-rank p95 with one observation per completed lookup', () => {
  const samples = Array.from({ length: 20 }, (_, i) => ({
    durationMs: 20 - i, featureBytes: 10, historyCount: i, confirmedTick: i + 1491,
  }))
  assert.deepEqual(lookupStats(samples), { n: 20, historyAtLastLookup: 19, bytesAdded: 200, meanMs: 10.5, p95Ms: 19 })
  const stats = periodStats({ events: [], experiences: [] }, samples, 'second')
  assert.equal(stats.lookups.meanMs, 5.5)
  assert.equal(stats.lookups.n, 10)
  assert.equal(stats.lookups.historyAtLastLookup, 19)
})

test('different detection sensitivity changes the windows; saved baseline stays intact', () => {
  const a = recording([[50, 4, 3], [58, 3, 10], [71, 5, 4]])
  const changes = measure(a, 10)
  assert.equal(changes.conditions[0].byPeriod.all.counts.raw, 1)
  assert.equal(measure(a, 3).conditions[0].byPeriod.all.counts.confirmed, 2)
  assert.equal(a.events.length, 3)
  assert.throws(() => measure({ ...a, frames: a.frames.slice(0, 300) }, 3))
})

test('retrospective similarities distinguish direct matches from inherited groups', () => {
  const a = recording([[10, 0, 4], [40, 0, 4], [40, 10, 4], [70, 10, 4], [100, 10, 4]])
  const group = inspectGroup(a, 0.5, 70)
  assert.deepEqual(group.map(x => x.matchedTick), [null, 10, 40])
  assert.deepEqual(group.map(x => x.toFirst), [1, 2 / 3, 0])
  assert.deepEqual(group.map(x => x.toTarget), [0, 2 / 3, 1])
  assert.equal(group[2].count, 3)
})
