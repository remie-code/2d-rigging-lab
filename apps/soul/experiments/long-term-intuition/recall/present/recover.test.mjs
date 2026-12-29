import assert from 'node:assert/strict'
import test from 'node:test'
import { recover } from './recover.mjs'

const run = { fireId: 1, startMs: 1000, endMs: 4000 }
const vad = { index: 0, startMs: 1100, endMs: 4100, availableMs: 4452, deltaMs: 3500, reason: 'soul-or-overlap' }
const annotation = { 1: { index: 0 } }
function example({ runs = [run], decisions = [vad], reviewed = {}, duration = 9000 } = {}) {
  const checks = runs.map(r => ({ fireId: r.fireId, fromMs: Math.max(0, r.startMs - 250),
    throughMs: Math.min(r.endMs + 352, duration), text: '後半。' }))
  const candidates = decisions.map(() => ({ text: '前半。後半。' }))
  return recover({ runs, decisions, candidates }, checks, reviewed, duration)
}

test('availability is after recording, VAD and log endpoints with alignment allowance', () => {
  const { supplements, audit } = example({ reviewed: annotation })
  assert.equal(audit[0].status, 'accepted')
  assert.equal(supplements[0].endMs, 4100)
  assert.equal(supplements[0].availableMs, 4600)
  const early = example({ reviewed: annotation, decisions: [{ ...vad, endMs: 3800, availableMs: 4152 }] })
  assert.equal(early.supplements[0].availableMs, 4500)
  assert.throws(() => example({ reviewed: annotation, duration: 4600 }))
})

test('a matching time alone cannot authorize text, boundary contact is not overlap', () => {
  assert.equal(example().audit[0].status, 'held')
  assert.deepEqual(example().supplements, [])
  assert.equal(example({ decisions: [{ ...vad, startMs: run.endMs }] }).audit[0].status, 'missing')
  assert.ok(example({ duration: 3900 }).audit[0].reasons.includes('boundary'))
  assert.throws(() => example({ reviewed: annotation, duration: 3900 }))
})

test('microphone, truncation, unreliable ending and VAD shared by runs remain excluded', () => {
  for (const change of [{ deltaMs: 300 }, { deltaMs: 1100 }, { reason: 'boundary-or-empty' }, { endMs: 4501 }]) {
    assert.throws(() => example({ reviewed: annotation, decisions: [{ ...vad, ...change }] }))
  }
  const runs = [run, { fireId: 2, startMs: 4050, endMs: 5000 }]
  assert.throws(() => example({ runs, reviewed: annotation }))
  assert.ok(example({ runs }).audit.every(a => a.reasons.includes('shared-vad')))
})

test('only reviewed suffix of final candidate is kept, no joining ambiguous segments', () => {
  const decisions = [{ ...vad, endMs: 2000 }, { ...vad, index: 1, startMs: 2500 }]
  assert.throws(() => example({ decisions, reviewed: annotation }))
  assert.throws(() => example({ decisions, reviewed: { 1: { index: 0, finalOnly: true } } }))
  const reviewed = { 1: { index: 1, offset: 3, finalOnly: true } }
  const { supplements, audit } = example({ decisions, reviewed })
  assert.equal(audit[0].overlapsWith.length, 2)
  assert.equal(supplements[0].text, '後半。')
  assert.equal(supplements[0].partial, true)
  assert.throws(() => example({ reviewed, decisions: [{ ...decisions[0], deltaMs: 550 }, decisions[1]] }))
})
