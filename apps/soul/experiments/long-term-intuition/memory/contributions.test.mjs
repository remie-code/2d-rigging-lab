import assert from 'node:assert/strict'
import { test } from 'node:test'
import { contributions } from './contributions.mjs'

function item(id, score, experienceId = id) {
  return Object.freeze({ id, score, experienceId, path: id + '.md' })
}

test('stable ranking keeps one representative per experience, retaining source and duplicate links', () => {
  const input = Object.freeze([item('later', 0.5, 'a'), item('b', 0.5), item('a', 0.75), item('c', 0.5)])
  const { contributors, skipped, score } = contributions(input)
  assert.deepEqual(contributors, [
    { ...input[2], contribution: 0.75 },
    { ...input[1], contribution: 0.0625 },
    { ...input[3], contribution: 0.03125 },
  ])
  assert.equal(score, 0.84375)
  assert.deepEqual(skipped, [{ ...input[0], reason: 'duplicate', duplicateOf: 'a' }])
  assert.deepEqual(contributions(input), { score, contributors, skipped })
})

test('strongest and limit distinguish why a representative and its retelling were passed over', () => {
  const input = [item('a', 0.6), item('b', 0.4), item('c', 0.4, 'b'), item('d', 0)]
  for (const [options, reason] of [[{ mode: 'strongest' }, 'strongest'], [{ limit: 1 }, 'limit']]) {
    const result = contributions(input, options)
    assert.equal(result.score, 0.6)
    assert.deepEqual(result.skipped, [
      { ...input[1], reason }, { ...input[2], reason: 'duplicate', duplicateOf: 'b' },
      { ...input[3], reason: 'zero' },
    ])
  }
})

test('the overlap bonus halves with rank and is bounded for large limits', () => {
  const input = Array.from({ length: 100 }, (_, i) => item(String(i), 0.5))
  const defaults = contributions(input)
  assert.equal(defaults.contributors.length, 3)
  assert.equal(defaults.skipped.length, 97)
  const result = contributions(input, { limit: 100 })
  assert.equal(result.contributors[3].contribution, 0.03125)
  assert.equal(result.score, 0.75)
  assert.ok(result.skipped.every(c => c.reason === 'saturated'))
})

test('empty, zero, and saturated scores do not manufacture a contribution', () => {
  assert.deepEqual(contributions([]), { score: 0, contributors: [], skipped: [] })
  assert.equal(contributions([item('none', 0)]).contributors.length, 0)
  const result = contributions([item('a', 1), item('b', 0.5), item('c', 0, 'a')])
  assert.equal(result.score, 1)
  assert.deepEqual(result.skipped.map(c => c.reason), ['saturated', 'zero'])
})

test('invalid candidates or settings fail explicitly', () => {
  for (const bad of [null, undefined, {}, [null], [item('', 0)], [item('x', 1, ' ')]]) {
    assert.throws(() => contributions(bad), TypeError)
  }
  for (const score of [-1, 1.01, '0', NaN, Infinity]) assert.throws(() => contributions([item('a', score)]), RangeError)
  for (const limit of [0, -1, Infinity, 1.5]) assert.throws(() => contributions([], { limit }), RangeError)
  assert.throws(() => contributions([], { mode: 'all' }), RangeError)
})
