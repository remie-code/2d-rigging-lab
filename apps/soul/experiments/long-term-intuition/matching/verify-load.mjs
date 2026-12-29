import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { loadPair } from './load.mjs'

const cases = []
const zeros = []
const heap = process.memoryUsage().heapUsed
let total = 0
for (const clip of ['arknights', 'elden', 'endfield']) {
  const start = performance.now()
  const first = await loadPair(clip, 'visual', 'moment')
  const coldMs = performance.now() - start
  const frames = first.earlier.rows.map(r => r.frameKey)
  assert.equal(frames.length, 300)
  let sharedSpeech
  for (const method of ['lexical', 'semantic', 'visual', 'combined']) {
    for (const grain of ['moment', 'sequence', 'episode']) {
      for (const basis of ['snapshot', 'month-earlier']) {
        const args = [clip, method, grain, basis]
        const pair = await loadPair(...args)
        assert.deepEqual([pair.method, pair.grain, pair.basis], args.slice(1))
        cases.push({ args, pair })
        assert.equal(pair.earlier.snapshot, 'month-earlier')
        assert.equal(pair.recent.snapshot, 'previous-day')
        for (const side of [pair.earlier, pair.recent]) {
          assert.equal(side.clipId, clip)
          for (const row of side.rows) {
            total++
            assert.equal(row.method, method)
            assert.equal(row.grain, grain)
            assert.ok(row.speechIndex === null ? row.speechKey === null : row.speechKey <= row.speechIndex)
            assert.equal(row.frameKey, row.frameMs === null ? null : frames[row.frameMs / 1000])
            if (row.frameKey !== null) assert.ok(row.frameKey <= row.frameMs && row.frameMs <= row.timeMs)
            if (row.zeroVariance) {
              assert.equal(clip, 'endfield')
              assert.equal(method, 'lexical')
              assert.equal(row.timeMs, 49856)
              assert.ok(row.candidates.every(c => c.score === 0))
              zeros.push([basis, side.snapshot, grain, row.candidates.length])
            }
          }
          if (method !== 'visual') {
            const keys = side.rows.map(r => r.speechKey)
            sharedSpeech ??= keys
            assert.deepEqual(keys, sharedSpeech)
          }
        }
      }
    }
  }
  console.log({ clip, coldMs, allConditionsMs: performance.now() - start, frameRuns: new Set(frames).size,
    utterances: sharedSpeech.length, distinctUtterances: new Set(sharedSpeech).size })
}
assert.equal(cases.length, 72)
assert.equal(total, 13284)
assert.equal(zeros.filter(r => !r[3]).length, 6)
const flat = zeros.filter(r => r[3])
assert.equal(flat.length, 3)
assert.ok(flat.every(([basis, snapshot]) => basis === 'month-earlier' && snapshot === 'previous-day'))
const times = []
for (let pass = 0; pass < 100; pass++) {
  const before = performance.now()
  for (const { args, pair } of cases) assert.equal(await loadPair(...args), pair)
  times.push(performance.now() - before)
}
times.sort((a, b) => a - b)
console.log({ pairs: cases.length, total, zeros, medianFor72Ms: times[49], p95For72Ms: times[94],
  heapDeltaMiB: (process.memoryUsage().heapUsed - heap) / 2 ** 20 })
