import test from 'node:test'
import assert from 'node:assert/strict'
import { config, masked, selectEvents } from './detector.mjs'
import { buildExperiences, experienceConfig, heatmapFeature, similarity } from './experience.mjs'

function input(length, samples = []) {
  const frames = Array.from({ length }, () => ({ status: 'ready', scores: Array(144).fill(0) }))
  for (const [tick, cell, value] of samples) frames[tick].scores[cell] = value
  return { frames, masked, config }
}

test('fixed windows merge simultaneous and late triggers, never extend, include an exact EOF boundary', () => {
  const a = input(50, [[9, 0, 2], [10, 2, 4], [10, 10, -5], [29, 7, -9], [30, 10, 4], [49, 4, 4]])
  const r = buildExperiences(a)
  assert.deepEqual(r.events, selectEvents(a, 3))
  assert.deepEqual(r.experiences.map(x => [x.startTick, x.endTick, x.confirmedTick, x.events.length]),
    [[10, 30, 30, 3], [30, 50, 50, 2]])
  assert.equal(r.pending, null)
  assert.equal(r.experiences[0].strength, 9)
  assert.deepEqual(r.experiences[0].peak, { tick: 29, cell: 7, score: -9 })
  assert.equal(r.experiences[1].peak.tick, 30)
})

test('equal peaks use the earlier tick then lower cell, recomputation honors the requested threshold', () => {
  const a = input(40, [[10, 10, 4], [11, 8, 6], [11, 1, -6], [12, 0, 6]])
  const snapshot = JSON.stringify(a)
  assert.equal(buildExperiences(a).experiences[0].peak.cell, 1)
  assert.equal(buildExperiences(a, 5).experiences[0].startTick, 11)
  assert.deepEqual(buildExperiences(a, 8).experiences, [])
  assert.equal(JSON.stringify(a), snapshot)
})

test('pending tail has no score, matches or decision until the two seconds have elapsed', () => {
  const a = input(70, [[10, 3, 6], [28, 4, 8], [30, 10, 16]])
  const prefix = buildExperiences(a, 3, { untilTick: 29 })
  assert.equal(prefix.experiences.length, 0)
  assert.deepEqual(prefix.pending, { startTick: 10, endTick: 30, events: prefix.events })
  const atBoundary = buildExperiences(a, 3, { untilTick: 30 })
  assert.equal(atBoundary.experiences.length, 1)
  assert.equal(atBoundary.experiences[0].strength, 8)
  assert.equal(atBoundary.pending, null)
  assert.equal(buildExperiences(a, 3, { untilTick: 31 }).pending.startTick, 30)
  assert.throws(() => buildExperiences(a, 3, { untilTick: 71 }), /prefix/)
})

test('missing context, gap and warmup leave a completed group without a matchable feature', () => {
  const a = input(150, [[2, 2, 6], [30, 2, 6], [60, 2, 6], [90, 2, 6], [120, 2, 6]])
  a.frames[26].status = 'warmup'
  a.frames[70].status = 'gap'
  const measures = []
  const r = buildExperiences(a, 3, { onLookup: info => measures.push(info) })
  assert.deepEqual(r.experiences.map(x => x.comparable), [false, false, false, true, true])
  assert.deepEqual(r.experiences.map(x => x.matches.length), [0, 0, 0, 0, 1])
  assert.deepEqual(measures.map(x => x.historyCount), [0, 1])
  assert.equal(measures[0].featureBytes, 30 * 144 * 4)
  assert.ok(measures.every(x => x.durationMs >= 0))
  assert.equal(heatmapFeature(a, 140), null)
})

test('silence never matches, masks, sign, location, amplitude and order matter', () => {
  const feature = samples => heatmapFeature(input(30, samples), 10)
  const a = feature([[10, 3, 6], [18, 12, -6]])
  const silence = feature([])
  assert.equal(similarity(silence, silence), 0)
  assert.equal(similarity(a, silence), 0)
  assert.equal(similarity(a, null), 0)
  assert.equal(similarity(a, a), 1)
  assert.equal(similarity(a, feature([[10, 3, -6], [18, 12, 6]])), 0)
  assert.equal(similarity(a, feature([[10, 12, -6], [18, 3, 6]])), 0)
  assert.equal(similarity(a, feature([[10, 4, 6], [18, 13, -6]])), 0)
  assert.equal(similarity(a, feature([[10, 3, 3], [18, 12, -3]])), 2 / 3)
  assert.equal(similarity(a, feature([[10, 3, 6], [18, 12, -6], [3, 67, 255]])), 1)
  assert.equal(similarity(a, feature([[10, 3, 6], [18, 4, 6]])), experienceConfig.similarityThreshold)
})

test('the prelude and subthreshold movement contribute, but the next boundary does not', () => {
  const a = input(31, [[10, 2, 4], [30, 8, 5]])
  const b = input(31, [[0, 2, 2], [10, 2, 4], [29, 6, 2]])
  assert.equal(similarity(heatmapFeature(a, 10), heatmapFeature(b, 10)), 2 / 3)
})

test('only confirmed earlier matches appear, strongest five first, ties break by earlier onset', () => {
  const a = input(240, [4, 8, 8, 8, 8, 8, 8, 8].map((score, i) => [10 + i * 30, 9, score]))
  const first = buildExperiences(a)
  assert.deepEqual(first, buildExperiences(a))
  assert.deepEqual(first.experiences[0].matches, [])
  assert.deepEqual(first.experiences.at(-1).matches.map(m => m.index), [1, 2, 3, 4, 5])
  assert.equal(first.experiences[1].matches[0].similarity, 2 / 3)
  for (const x of first.experiences) for (const m of x.matches) {
    assert.ok(first.experiences[m.index].confirmedTick <= x.startTick)
  }
})

test('replacing all future frames preserves the entire confirmed prefix', () => {
  const past = [[10, 8, 4], [40, 8, 5], [59, 7, 6]]
  const a = input(100, [...past, [60, 8, 100], [90, 12, 20]])
  const b = input(100, past)
  b.frames[60].status = 'gap'
  const prefix = buildExperiences(a, 3, { untilTick: 60 })
  assert.deepEqual(prefix, buildExperiences(b, 3, { untilTick: 60 }))
  for (const recording of [a, b]) {
    const confirmed = buildExperiences(recording).experiences.filter(x => x.confirmedTick <= 60)
    assert.deepEqual(confirmed, prefix.experiences)
  }
})
