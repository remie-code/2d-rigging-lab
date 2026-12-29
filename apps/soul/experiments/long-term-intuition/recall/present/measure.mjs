// Times are wall-clock milliseconds. This is a phase-by-phase replay, not an
// end-to-end latency test. Assertions and file reads are outside timed regions.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { match } from '../matching/rank.mjs'
import { inputsAt } from './inputs.mjs'
import { clips, output } from './sources.mjs'

const read = name => JSON.parse(readFileSync(new URL(`../../tmp/${name}.json`, import.meta.url)))
const { modelSetupMs, points } = read('recall/present/cpu-times')
const { dim, ids } = read('vision/frames')
const bytes = readFileSync(new URL('../../tmp/vision/frames.f32', import.meta.url))
const values = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4)
assert.equal(values.length, ids.length * dim)
function distribution(data) {
  const sorted = [...data].sort((a, b) => a - b)
  assert.ok(data.length && data.every(x => Number.isFinite(x) && x >= 0))
  const rounded = n => Number(n.toFixed(3))
  return { n: data.length, median: rounded((sorted[Math.floor((data.length - 1) / 2)] +
    sorted[Math.floor(data.length / 2)]) / 2), p95: rounded(sorted[Math.ceil(0.95 * data.length) - 1]),
    max: rounded(sorted.at(-1)), sum: rounded(data.reduce((a, b) => a + b, 0)) }
}

const summary = { modelSetupMs, recordings: {} }
let index = 0
for (const { clipId } of clips) {
  const present = read(`recall/present/${clipId}`)
  const saved = read(`recall/present/${clipId}.inputs`)
  const past = read(`recall/past/${clipId}-cues`)
  const embedding = read(`recall/embedding/${clipId}`)
  const reference = read(`recall/matching/${clipId}`)
  const frames = new Map()
  for (const [i, id] of ids.entries()) {
    const [clip, ms] = id.split(':')
    if (clip === clipId) frames.set(Number(ms), values.subarray(i * dim, (i + 1) * dim))
  }
  assert.equal(frames.size, 300)
  inputsAt(present, frames, 0)
  const samples = []
  for (const [i, expected] of saved.points.entries()) {
    const row = points[index++]
    assert.equal(row.pointId, expected.pointId)
    assert.equal(row.availableMs, expected.availableMs)
    const start = performance.now()
    const input = inputsAt(present, frames, i)
    row.times.inputs = performance.now() - start
    assert.ok(JSON.stringify(input) === JSON.stringify(expected))
    row.times.subtotal = row.times.total + row.times.inputs
    samples.push(row.times.subtotal)
  }
  // Replay all conditions together to retain per-stream acceptance history.
  match(past, saved, embedding)
  const ranking = []
  for (let pass = 0; pass < 3; pass++) {
    const start = performance.now()
    const run = match(past, saved, embedding)
    ranking.push(performance.now() - start)
    assert.ok(JSON.stringify(run.points) === JSON.stringify(reference.points), 'Different ranking or decisions')
  }
  summary.recordings[clipId] = { subtotal: distribution(samples), rankingMs: ranking,
    rankingMedianMs: distribution(ranking).median }
}
assert.equal(index, points.length)
summary.phases = Object.fromEntries(Object.keys(points[0].times).map(key =>
  [key, distribution(points.map(p => p.times[key]))]))
writeFileSync(join(output, 'timings.json'), JSON.stringify({ summary, points }, null, 2))
console.log(JSON.stringify(summary, null, 2))
