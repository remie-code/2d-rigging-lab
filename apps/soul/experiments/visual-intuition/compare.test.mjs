import test from 'node:test'
import assert from 'node:assert/strict'
import { config, masked, selectEvents } from './detector.mjs'
import { inspectCell, minuteCounts, summarize } from './compare.mjs'
import { datasetRoot } from './dataset.mjs'
import { join } from 'node:path'

test('active, archived and unpublished recordings stay separate', () => {
  assert.equal(datasetRoot('--initial'), join(datasetRoot(), 'initial-30s/'))
  assert.equal(datasetRoot('--stage'), join(datasetRoot(), 'stage-5min/'))
  assert.throws(() => datasetRoot('../'), /Expected/)
})

function sample(length, changes, gaps = []) {
  const frames = Array.from({ length }, (_, tick) => ({
    status: gaps.includes(tick) ? 'gap' : 'ready', scores: Array(144).fill(0),
  }))
  for (const [tick, cell, score] of changes) frames[tick].scores[cell] = score
  const analysis = { frames, config, masked }
  analysis.events = selectEvents(analysis)
  return analysis
}

test('separates spatial regions, continuation, same-tick events and chained groups', () => {
  const a = sample(20, [[0, 2, 3], [0, 3, 6], [0, 10, -3], [1, 3, 4],
    [5, 10, 5], [10, 2, 4], [16, 5, 5]])
  const snapshot = JSON.stringify(a)
  assert.deepEqual(summarize(a), {
    totalMs: 2000, readyMs: 2000, regions: 6, suppressed: 1, events: 5,
    increases: 4, decreases: 1, perMinute: 150, perReadyMinute: 150,
    distinctTicks: 4, simultaneousTicks: 1, maxAtTick: 2,
    groups: 2, medianIntervalMs: 500, maxIntervalMs: 600, peakCount: 3, peakTick: 0,
  })
  assert.equal(JSON.stringify(a), snapshot)
})

test('one-second sliding window is half-open, even-length median averages adjacent values', () => {
  const a = sample(20, [[0, 2, 5], [4, 2, 5], [10, 2, 5], [10, 5, 5]])
  const s = summarize(a)
  assert.equal(s.peakCount, 3)
  assert.equal(s.peakTick, 1)
  assert.equal(s.medianIntervalMs, 500)
})

test('a gap cuts the chain, missing and warmup time are excluded from ready rates', () => {
  const a = sample(12, [[2, 2, 4], [4, 2, 5]], [3])
  a.frames[0].status = 'warmup'
  const s = summarize(a)
  assert.equal(s.groups, 2)
  assert.equal(s.medianIntervalMs, null)
  assert.equal(s.maxIntervalMs, null)
  assert.equal(s.perMinute, 100)
  assert.equal(s.perReadyMinute, 120)
})

test('no events or no ready frames are distinguishable and have no peak time', () => {
  const first = summarize(sample(20, []))
  assert.equal(first.groups, 0)
  assert.equal(first.perReadyMinute, 0)
  assert.equal(first.peakTick, null)
  const second = summarize(sample(2, [], [0, 1]))
  assert.equal(second.perReadyMinute, null)
  assert.equal(second.perMinute, 0)
})

test('elapsed minutes are half-open and keep a silent final minute', () => {
  const a = sample(1800, [[599, 2, 5], [600, 6, 4], [600, 7, -3]])
  assert.deepEqual(minuteCounts(a), [1, 2, 0])
})

test('cell audit splits the two windows and ignores unrelated pixels', () => {
  const gray = new Uint8Array(34 * 57600)
  for (let tick = 0; tick <= 33; tick++) {
    const value = tick <= 30 ? tick % 2 * 24 : (tick - 30) * 10
    for (let y = 60; y < 80; y++) {
      const offset = tick * 57600 + y * 320 + 60
      gray.fill(value, offset, offset + 20)
    }
  }
  assert.deepEqual(inspectCell(gray, 33, 51, config), { baseline: 24, sd: 0, recent: 10 })
  assert.deepEqual(inspectCell(gray, 33, 52, config), { baseline: 0, sd: 0, recent: 0 })
  assert.throws(() => inspectCell(gray, 32, 51, config), /history/)
})
