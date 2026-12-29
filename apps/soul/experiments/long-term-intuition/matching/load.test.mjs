import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPairLoader, frameKeys, speechKeys } from './load.mjs'

const clip = { clipId: 'elden', videoId: '5hOi1tQzVpw', broadcastDate: '2026-12-16',
  startMs: 3710000, durationMs: 300000 }
const speech = ['ＡＢＣ', '違う', 'ABC'].map((text, i) => ({
  text, speaker: 'you', endMs: 1500 + i * 1000, availableMs: 1852 + i * 1000,
}))

test('utterance keys are clip-local first occurrences known at that time', () => {
  assert.deepEqual(speechKeys(speech), [0, 1, 0])
  assert.deepEqual(speechKeys(speech.slice(0, 2)), [0, 1])
  assert.deepEqual(speechKeys(speech.slice(2)), [0])
  assert.throws(() => speechKeys(speech.toReversed()))
  assert.throws(() => speechKeys([{ ...speech[0], speaker: 'soul' }]))
})

test('gradual changes use the anchor rather than the previous frame, without retroactive regrouping', () => {
  const path = [0, 0.25, 0.50, 0.75, 0].map(x => [Math.cos(x), Math.sin(x)])
  assert.deepEqual(frameKeys(path), [0, 0, 2000, 2000, 4000])
  assert.deepEqual(frameKeys(path.slice(0, 3)), [0, 0, 2000])
  assert.deepEqual(frameKeys([[1, 0], [0.95, Math.sqrt(1 - 0.95 ** 2)]]), [0, 0])
  assert.throws(() => frameKeys([[0, 0]]))
})

function fixture(change = () => {}) {
  const calls = []
  const load = createPairLoader(async file => {
    calls.push(file)
    if (file.includes('stimuli/')) return { ...clip, speech }
    const old = file.endsWith('month-earlier.json')
    const head = { ...clip, snapshot: old ? 'month-earlier' : 'previous-day', commit: old ? 'first' : 'second' }
    if (file.includes('memory/')) return head
    const zero = { mean: 0, std: 0 }
    const normal = { mean: 0.2, std: 0.1 }
    const results = ['lexical', 'combined'].flatMap(method => speech.map((s, i) => {
      const combined = method === 'combined'
      const stats = combined ? { semantic: zero, visual: normal } : old ? zero : normal
      return {
        method, grain: 'moment', timeMs: s.availableMs, speechIndex: i,
        frameMs: combined ? (i + 1) * 1000 : null,
        stats, earlierStats: combined ? stats : zero,
        candidates: old ? [] : [{ raw: 0.3, score: 1 }],
        ...(combined && !old ? { earlierCandidates: [{ score: 0.5 }] } : {}),
      }
    }))
    const data = { ...head, results }
    change(data)
    return data
  }, async () => {
    calls.push('frames')
    return new Map([[clip.clipId, Array.from({ length: 300 }, (_, i) => i < 3 ? 0 : 3000)]])
  })
  return { calls, load }
}

test('concurrent and repeated calls share reads and cannot mutate other configurations', async () => {
  const { load, calls } = fixture()
  const args = ['elden', 'lexical', 'moment']
  const [current, duplicate] = await Promise.all([load(...args), load(...args)])
  assert.equal(current, duplicate)
  assert.equal(current, await load(...args, 'snapshot'))
  assert.equal(calls.length, 5)
  assert.equal(current.recent.rows[0].zeroVariance, false)
  assert.throws(() => { current.recent.rows[0].candidates[0].score = 0 })
  const fixed = await load(...args, 'month-earlier')
  assert.equal(fixed.basis, 'month-earlier')
  assert.equal(fixed.earlier.rows[0].candidates.length, 0)
  assert.equal(fixed.recent.rows[0].zeroVariance, true)
  assert.equal(fixed.recent.rows[0].candidates[0].score, 0)
  assert.equal(current.recent.rows[0].candidates[0].score, 1)
  const mixed = await load('elden', 'combined', 'moment', 'month-earlier')
  assert.equal(mixed.recent.rows[0].zeroVariance, false)
  assert.equal(mixed.recent.rows[0].candidates[0].score, 0.5)
  assert.deepEqual(mixed.recent.rows.map(r => [r.speechKey, r.frameKey]), [[0, 0], [1, 0], [0, 3000]])
  assert.equal(calls.length, 6)
})

test('reject invalid options before reading and reject wrong revisions, timings, or absent calibration', async () => {
  const { calls, load } = fixture()
  for (let i = 0; i < 4; i++) {
    const args = ['elden', 'lexical', 'moment', 'snapshot']
    args[i] = '../other'
    await assert.rejects(load(...args), RangeError)
  }
  assert.deepEqual(calls, [])
  for (const change of [
    data => { data.commit = 'stale' },
    data => { data.results.at(-1).frameMs += 1000 },
    data => { delete data.results.at(-1).earlierCandidates },
  ]) {
    await assert.rejects(fixture(change).load('elden', 'combined', 'moment', 'month-earlier'))
  }
})
