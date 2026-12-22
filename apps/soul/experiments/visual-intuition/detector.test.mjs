import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { config, createDetector, masked, selectEvents } from './detector.mjs'
import { analyze, saveInitial } from './analyze.mjs'
import { crop, masks, observation, sources } from './sources.mjs'

const size = 320 * 180
const cell = 37
function frame(entries = []) {
  const image = new Uint8Array(size)
  for (const [index, value] of entries) {
    for (let y = 0; y < 20; y++) {
      const p = (Math.floor(index / 16) * 20 + y) * 320 + (index % 16) * 20
      image.fill(value, p, p + 20)
    }
  }
  return image
}

function run(images) {
  const observe = createDetector()
  const analysis = { config, masked, frames: images.map(observe) }
  analysis.events = selectEvents(analysis)
  return analysis
}
const zero = frame()
const signal = frame([[cell, 60]])

test('static stays zero; a repeating texture can stop then resume exactly once each', () => {
  const still = run(Array(90).fill(zero))
  assert.deepEqual(still.events, [])
  assert.ok(still.frames.every(f => f.scores.length === 144 && f.scores.every(x => x === 0)))
  const a = run(Array.from({ length: 125 }, (_, i) =>
    (i >= 40 && i < 80) || i % 2 === 1 ? signal : zero))
  assert.deepEqual(a.events, [
    { tick: 40, cell, score: -10 },
    { tick: 80, cell, score: 10 },
  ])
  assert.equal(a.frames[42].scores[cell], -30)
  assert.equal(a.frames[82].scores[cell], 30)
})

test('initial history and a gap both require 33 new differences before comparisons', () => {
  const a = run([...Array(35).fill(zero), null, ...Array(34).fill(signal)])
  assert.deepEqual(a.frames.map(f => f.status), [
    ...Array(33).fill('warmup'), 'ready', 'ready', 'gap', ...Array(33).fill('warmup'), 'ready',
  ])
  assert.ok(a.frames.every(f => f.scores.every(x => x === 0)))
  assert.deepEqual(a.events, [])
  assert.throws(() => createDetector()(new Uint8Array(1)), /320x180/)
})

test('baseline variability discounts equal shifts, and small noise is rejected', () => {
  function result(baseline, recent) {
    let value = 0
    const images = [zero]
    for (const d of [...baseline, recent, recent, recent]) {
      value += value + d <= 255 ? d : -d
      images.push(frame([[cell, value]]))
    }
    return run(images).frames[33].scores[cell]
  }
  assert.equal(result(Array(30).fill(20), 30), 5)
  assert.equal(result(Array.from({ length: 30 }, (_, i) => i % 2 * 40), 30), 0.5)
  assert.equal(result(Array(30).fill(0), 1), 0)
})

test('local motion survives at distinct locations, avatar masks are ignored', () => {
  assert.equal(masked.length, 38)
  assert.ok([67, 83].every(x => masked.includes(x)))
  const input = frame([[cell, 54], [14, 72], ...masked.map(i => [i, 255])])
  const a = run([...Array(39).fill(zero), input, input, input, input])
  assert.deepEqual(a.events, [{ tick: 39, cell: 14, score: 12 }, { tick: 39, cell, score: 9 }])
  assert.ok(a.frames.every(f => masked.every(i => f.scores[i] === 0)))
})

test('a new local signal can appear during steady motion of the whole screen', () => {
  const background = frame().fill(20)
  const changed = frame([[cell, 100]])
  const a = run([...Array.from({ length: 40 }, (_, i) => i % 2 ? background : zero), changed])
  assert.deepEqual(a.events, [{ tick: 40, cell, score: 10 }])
})

test('same-sign regions merge and follow neighbors, opposite signs and recovery stay distinct', () => {
  function ready(...entries) {
    const scores = Array(144).fill(0)
    for (const [i, score] of entries) scores[i] = score
    return { status: 'ready', scores }
  }
  const a = { config, masked, frames: [
    ready([0, 3], [17, 8], [18, -6], [15, 4], [16, 3]),
    ready([34, 5], [8, 9]),
    ready([34, -3]), ready(), ready([34, -3]),
    { status: 'gap', scores: Array(144).fill(0) }, ready([34, -3]),
  ] }
  assert.deepEqual(selectEvents(a), [
    { tick: 0, cell: 17, score: 8 }, { tick: 0, cell: 15, score: 4 },
    { tick: 0, cell: 18, score: -6 }, { tick: 1, cell: 8, score: 9 },
    { tick: 2, cell: 34, score: -3 }, { tick: 4, cell: 34, score: -3 }, { tick: 6, cell: 34, score: -3 },
  ])
  assert.deepEqual(selectEvents(a, 128), [])
  assert.throws(() => selectEvents(a, 0), /threshold/)
  assert.equal(selectEvents(a).length, 7)
})

test('future images, gaps and end of input cannot change scores or events in the common prefix', () => {
  const prefix = [...Array(38).fill(zero), signal, zero]
  const base = run(prefix)
  assert.ok(base.events.length > 0)
  for (const future of [[null, signal], [zero, frame().fill(255)], Array(50).fill(zero)]) {
    const longer = run([...prefix, ...future])
    assert.deepEqual(longer.frames.slice(0, prefix.length), base.frames)
    assert.deepEqual(longer.events.filter(e => e.tick < prefix.length), base.events)
  }
})

test('10 Hz manifest enforces timestamps, gaps, geometry and byte count', () => {
  const m = { name: 'arknights', id: sources.arknights.id, startMs: 300000, durationMs: 300, stepMs: 100,
    observation, masks, crop, ptsUs: [300000000, null, 300200000] }
  const gray = new Uint8Array(size * 3)
  const check = patch => analyze(m.name, { ...m, ...patch }, gray)
  assert.deepEqual(check({}).analysis.frames.map(f => f.status), ['warmup', 'gap', 'warmup'])
  assert.throws(() => check({ stepMs: 50 }), /cadence/)
  assert.throws(() => check({ masks: [] }), /geometry/)
  assert.throws(() => check({ ptsUs: [300000000, null, 300200001] }), /presentation/)
  assert.throws(() => check({ ptsUs: [300000000, null, 300100000] }), /presentation/)
  assert.throws(() => analyze(m.name, m, gray.slice(1)), /cadence/)
})

test('reselection and a different run cannot overwrite initial data', async t => {
  const root = fileURLToPath(new URL('./tmp/', import.meta.url))
  await mkdir(root, { recursive: true })
  const dir = await mkdtemp(join(root, 'detector-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'analysis.json')
  const initial = run([...Array(34).fill(zero), signal])
  await saveInitial(path, initial)
  const events = selectEvents(initial, 128)
  await saveInitial(path, initial)
  await assert.rejects(saveInitial(path, { ...initial, events }), /preserved/)
  const stored = JSON.parse(await readFile(path, 'utf8'))
  assert.equal(stored.events.length, 1)
  assert.deepEqual(stored, initial)
})
