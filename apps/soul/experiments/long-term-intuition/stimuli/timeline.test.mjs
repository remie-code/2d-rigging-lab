import assert from 'node:assert/strict'
import { test } from 'node:test'
import { acceptedSpeech, atTime, auditSpeech, checkFrames } from './timeline.mjs'

const clip = { clipId: 'demo', videoId: 'v', startMs: 12000, durationMs: 300 }
const frames = {
  ...clip, name: 'demo', id: 'v', stepMs: 100, source: { kind: 'local', origin: 0 },
  replay: { width: 960, height: 540 }, ptsUs: [12000000, 12099999, 12102000],
}

test('a frame must be from the exact clip and less than one tick old', () => {
  checkFrames(clip, frames)
  for (const pts of [null, 12000000, 12100001]) {
    assert.throws(() => checkFrames(clip, { ...frames, ptsUs: [12000000, pts, 12102000] }))
  }
  for (const change of [{ id: 'other' }, { startMs: 0 }, { ptsUs: [12000000] }]) {
    assert.throws(() => checkFrames(clip, { ...frames, ...change }))
  }
})

test('future words, pictures and non-host rows do not reach the decision', () => {
  const first = { speaker: 'you', startMs: 10, endMs: 80, availableMs: 150, text: '先' }
  const later = { speaker: 'you', startMs: 155, endMs: 220, availableMs: 250, text: '後' }
  const m = { ...frames, speech: [first, later, ...['viewer', 'soul'].map(speaker => ({ ...first, speaker }))] }
  assert.deepEqual(atTime(m, 149).speech, [])
  assert.deepEqual(atTime(m, 150), { tick: 1, ptsUs: 12099999, speech: [first] })
  assert.deepEqual(atTime(m, 250).speech, [first, later])
  assert.deepEqual(atTime(m, 150), atTime({ ...m, ptsUs: [12000000, 12099999, 12200000], speech: [first] }, 150))
  assert.throws(() => atTime(m, -1))
  assert.throws(() => atTime(m, 300))
})

const row = { startMs: 100, endMs: 500, availableMs: 852, text: '入力' }
const mic = { type: 'judgment', trigger: 'transcript', ok: true, wallTimeMs: 1350, latencyMs: 200 }
const decide = (events, reviewed = [0]) => auditSpeech([row], events, 100, 3000, reviewed).decisions
test('manual review, microphone timing and absence of overlapping reply are all required', () => {
  assert.deepEqual(acceptedSpeech([row], decide([mic])), [{ ...row, speaker: 'you' }])
  assert.equal(decide([mic], [])[0].reason, 'unclear-or-game-voice')
  assert.equal(decide([{ ...mic, trigger: 'viewer' }])[0].reason, 'no-mic-match')
  assert.equal(decide([{ ...mic, wallTimeMs: 2300 }])[0].reason, 'no-mic-match')
  const reply = { type: 'latency', spoken: true, fireId: 3, wallTimeMs: 700 }
  assert.equal(decide([mic, reply, { type: 'fire', fireId: 3, wallTimeMs: 1700 }])[0].reason, 'soul-or-overlap')
  assert.throws(() => decide([mic, reply]))
})

test('never include a truncated ending or a segment with premature availability', () => {
  assert.equal(auditSpeech([row], [mic], 100, 852, [0]).decisions[0].reason, 'boundary-or-empty')
  assert.throws(() => auditSpeech([{ ...row, availableMs: 400 }], [mic], 100, 3000, [0]))
})
