import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { config, masked } from './detector.mjs'
import { buildExperiences } from './experience.mjs'
import { applyHabituation } from './habituation.mjs'

function recording(length, entries) {
  const frames = Array.from({ length }, () => ({ status: 'ready', scores: Array(144).fill(0) }))
  for (const [tick, cell, score] of entries) frames[tick].scores[cell] = score
  return { frames, masked, config }
}

function repeated(strengths) {
  return buildExperiences(recording(strengths.length * 30, strengths.map((s, i) => [10 + i * 30, 7, s])))
}

test('multiple regions and simultaneous triggers count once; passes and skips both advance the root count', () => {
  const entries = []
  for (let i = 0; i < 10; i++) {
    const start = 10 + 30 * i
    entries.push([start, 1, -5], [start, 8, 3], [start + 19, 3, 4])
  }
  const built = buildExperiences(recording(300, entries))
  const result = applyHabituation(built)
  assert.equal(result.events.length, 30)
  assert.equal(result.experiences.length, 10)
  for (const [i, x] of result.experiences.entries()) {
    assert.equal(x.peak.score, -5)
    assert.equal(x.groupIndex, 0)
    assert.equal(x.matchedIndex, i === 0 ? null : 0)
    assert.equal(x.count, i + 1)
    assert.equal(x.factor, 0.7 ** i)
    assert.equal(x.adjustedStrength, 5 * 0.7 ** i)
    assert.equal(x.retained, i < 2)
  }
})

test('transitive inheritance can bridge unrelated endpoints and uses even a skipped parent', () => {
  // A and C have no common active cell. B shares a different half with each.
  const built = buildExperiences(recording(120, [
    [10, 0, 4], [40, 0, 4], [40, 10, 4], [70, 10, 4], [100, 0, 4],
  ]))
  const { experiences } = applyHabituation(built, 2 / 3, 0)
  assert.deepEqual(experiences.map(x => x.matchedIndex), [null, 0, 1, 0])
  assert.deepEqual(experiences.map(x => x.retained), [true, false, false, false])
  assert.deepEqual(experiences.map(x => x.count), [1, 2, 3, 4])
  assert.equal(experiences[2].groupIndex, 0)
  assert.equal(experiences[2].matches.some(m => m.index === 0), false)
  assert.deepEqual(applyHabituation(built, 0.67).experiences.map(x => x.groupIndex), [0, 1, 2, 0])
})

test('a zero similarity boundary still requires shared activity, opposite signs stay distinct', () => {
  const { experiences } = applyHabituation(repeated([4, -4, 4, -4]), 0, 1)
  assert.deepEqual(experiences.map(x => x.groupIndex), [0, 1, 0, 1])
  assert.deepEqual(experiences.map(x => x.count), [1, 1, 2, 2])
  assert.ok(experiences.every(x => x.retained && x.adjustedStrength === 4))
})

test('threshold equality is retained, values outside [0,1] are rejected, no rounding before selection', () => {
  const built = repeated([6, 6])
  assert.equal(applyHabituation(built, 1, 0.5).experiences[1].retained, true)
  assert.equal(applyHabituation(built, 1, 0.499999).experiences[1].retained, false)
  for (const value of [-0.01, 1.01, NaN, Infinity, null, '0.5']) {
    assert.throws(() => applyHabituation(built, value), RangeError)
    assert.throws(() => applyHabituation(built, 0.5, value), RangeError)
  }
})

test('a gap gives its group no prior, but earlier complete experiences persist without expiry', () => {
  const a = recording(990, [[10, 5, 3], [40, 5, 3], [970, 5, 3]])
  a.frames[41].status = 'gap'
  const built = buildExperiences(a)
  const x = applyHabituation(built).experiences
  assert.deepEqual(x.map(item => item.comparable), [true, false, true])
  assert.deepEqual(x.map(item => item.groupIndex), [0, 1, 0])
  assert.deepEqual(x.map(item => item.count), [1, 1, 2])
  assert.deepEqual(x.map(item => item.retained), [true, true, false])
  assert.equal(applyHabituation(repeated([3])).experiences[0].count, 1)
})

test('pending tails and later changes have no effect on past decisions or the initial data', () => {
  const a = recording(100, [[10, 3, 4], [40, 3, 4], [70, 3, 4]])
  const built = buildExperiences(a, 3, { untilTick: 89 })
  const saved = structuredClone(built)
  const prefix = applyHabituation(built)
  assert.equal(prefix.experiences.length, 2)
  assert.deepEqual(prefix.pending, saved.pending)
  assert.ok(!('retained' in prefix.pending))
  for (const future of [5, 100]) {
    a.frames[89].scores[0] = future
    const full = applyHabituation(buildExperiences(a))
    assert.deepEqual(full.experiences.slice(0, 2), prefix.experiences)
  }
  assert.deepEqual(applyHabituation(buildExperiences(a, 128)).experiences, [])
  applyHabituation(built, 0, 0)
  assert.deepEqual(built, saved)
  assert.deepEqual(applyHabituation(built), prefix)
})

test('five-minute Elden Ring recording: recalculate the same 30 s prefix at both similarity boundaries', async t => {
  const source = new URL('./tmp/elden/analysis.json', import.meta.url)
  const file = await readFile(source, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (!file) return t.skip('Local Elden Ring analysis unavailable')
  const analysis = JSON.parse(file)
  if (analysis.frames.length !== 3000) return t.skip('Needs the five-minute recording')
  const built = buildExperiences(analysis, 3, { untilTick: 300 })
  const original = applyHabituation(built).experiences.at(-1)
  assert.equal(original.startTick, 280)
  assert.equal(original.count, 1)
  assert.equal(original.matchedIndex, null)
  assert.equal(original.retained, true)
  const explored = applyHabituation(built, 0.2).experiences.at(-1)
  assert.equal(built.experiences[explored.matchedIndex].startTick, 98)
  assert.equal(explored.count, 7)
  assert.equal(explored.retained, false)
  assert.ok(Math.abs(explored.adjustedStrength - 0.617825) < 0.000001)
  assert.deepEqual(applyHabituation(built).experiences.at(-1), original)
  assert.equal(await readFile(source, 'utf8'), file)
})
