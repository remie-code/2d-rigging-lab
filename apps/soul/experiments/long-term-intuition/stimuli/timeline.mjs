import assert from 'node:assert/strict'

export function checkFrames(clip, input) {
  assert.equal(input.name, clip.clipId)
  assert.equal(input.id, clip.videoId)
  assert.equal(input.startMs, clip.startMs)
  assert.equal(input.durationMs, clip.durationMs)
  assert.equal(input.stepMs, 100)
  assert.deepEqual(input.source, { kind: 'local', origin: 0 })
  assert.deepEqual(input.replay, { width: 960, height: 540 })
  assert.equal(input.ptsUs.length, clip.durationMs / input.stepMs)
  for (const [tick, pts] of input.ptsUs.entries()) {
    const lag = (clip.startMs + tick * input.stepMs) * 1000 - pts
    assert.ok(Number.isSafeInteger(pts) && lag >= 0 && lag < input.stepMs * 1000, 'Missing, stale or future frame')
  }
}

// Sessions contain timing metadata only. They are used to label the recording
// offline, not to synthesize words or to drive any live action.
export function auditSpeech(rows, events, origin, durationMs, reviewed) {
  const transcript = events.filter(e => e.type === 'judgment' && e.trigger === 'transcript' && e.ok)
    .map(e => e.wallTimeMs - e.latencyMs - origin)
  const finishes = new Map(events.filter(e => e.type === 'fire').map(e => [e.fireId, e.wallTimeMs - origin]))
  const soul = events.filter(e => e.type === 'latency' && e.spoken)
    .map(e => ({ startMs: e.wallTimeMs - origin, endMs: finishes.get(e.fireId) }))
    .filter(e => e.startMs < durationMs + 500 && (e.endMs ?? Infinity) > -500)
  for (const s of soul) assert.ok(s.endMs >= s.startMs, 'Incomplete speech timing')
  const decisions = rows.map(({ startMs, endMs, availableMs, text }, index) => {
    assert.ok([startMs, endMs, availableMs].every(Number.isSafeInteger))
    assert.ok(0 <= startMs && startMs < endMs && endMs <= availableMs && availableMs <= durationMs)
    const overlap = soul.some(s => startMs < s.endMs + 500 && endMs > s.startMs - 500)
    const deltaMs = transcript.map(t => t - endMs).reduce((a, b) => Math.abs(a) <= Math.abs(b) ? a : b, Infinity)
    let reason = 'accepted'
    if (startMs === 0 || availableMs === durationMs || !text.trim()) reason = 'boundary-or-empty'
    else if (overlap) reason = 'soul-or-overlap'
    else if (!(deltaMs >= 300 && deltaMs <= 1100)) reason = 'no-mic-match'
    else if (!reviewed.includes(index)) reason = 'unclear-or-game-voice'
    return { index, startMs, endMs, availableMs, deltaMs, reason }
  })
  return { soul, decisions }
}

export function acceptedSpeech(rows, decisions) {
  return decisions.filter(d => d.reason === 'accepted')
    .map(({ index, startMs, endMs, availableMs }) => ({
      startMs, endMs, availableMs, speaker: 'you', text: rows[index].text,
    }))
}

// Archive PTS are absolute microseconds. All other time fields below are
// relative to the clip. A consumer never gets the rest of the transcript.
export function atTime(manifest, timeMs) {
  if (!Number.isSafeInteger(timeMs) || timeMs < 0 || timeMs >= manifest.durationMs) throw new RangeError('Outside clip')
  const tick = Math.floor(timeMs / manifest.stepMs)
  return {
    tick, ptsUs: manifest.ptsUs[tick],
    speech: manifest.speech.filter(s => s.speaker === 'you' && s.endMs <= s.availableMs && s.availableMs <= timeMs),
  }
}
