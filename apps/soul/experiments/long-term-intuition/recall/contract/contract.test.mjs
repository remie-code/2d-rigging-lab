import assert from 'node:assert/strict'
import test from 'node:test'
import { comparisonPoints, verifyArtifact } from './contract.mjs'

const clip = {
  clipId: 'elden', broadcastDate: '2026-12-16', videoId: 'fixture', startMs: 3710000, durationMs: 300000,
}
const speech = Array.from({ length: 12 }, (_, index) => ({
  startMs: index * 100, endMs: index * 100 + 50, availableMs: index * 100 + 75,
  speaker: 'you', text: `fixture ${index}`,
}))
const manifest = { ...clip, speech }
const points = comparisonPoints(clip, manifest)
const base = {
  clipId: clip.clipId, broadcastDate: clip.broadcastDate, schemaVersion: 1,
  version: 'fixture-v1', evidence: ['fixture.json'], missing: [],
}

test('retain local timing and index even with a nonzero archive offset', () => {
  assert.deepEqual(points[0], { ...speech[0], pointId: 'elden:0' })
  assert.deepEqual(points.at(-1), { ...speech.at(-1), pointId: 'elden:11' })
  verifyArtifact('past', { ...base, missing: ['absent item'] }, clip)
  verifyArtifact('present', { ...base, points, supplements: [{ speaker: 'soul' }] }, clip, points)
})

test('check the manifest against clip metadata and the original point count', () => {
  for (const change of [{ startMs: 0 }, { videoId: 'other' }, { speech: speech.slice(1) }]) {
    assert.throws(() => comparisonPoints(clip, { ...manifest, ...change }))
  }
})

test('reject invalid, unavailable, out-of-order and non-streamer reference speech', () => {
  for (const change of [
    { startMs: -1 }, { startMs: 0.5 }, { endMs: 0 }, { availableMs: 49 },
    { availableMs: clip.durationMs }, { availableMs: 176 }, { text: ' ' }, { speaker: 'soul' },
  ]) {
    const rows = [{ ...speech[0], ...change }, ...speech.slice(1)]
    assert.throws(() => comparisonPoints(clip, { ...manifest, speech: rows }), /elden:/)
  }
})

test('require both sides to bind a version, evidence and gaps to the clip', () => {
  for (const side of ['past', 'present']) {
    for (const change of [
      { schemaVersion: '1' }, { clipId: 'other' }, { broadcastDate: '2026-12-17' },
      { version: ' ' }, { evidence: [] }, { evidence: [''] }, { evidence: [1] },
      { missing: undefined }, { missing: [' '] },
    ]) {
      assert.throws(() => verifyArtifact(side, { ...base, points, ...change }, clip, points))
    }
  }
})

test('supplements, gaps, duplications and reordered points cannot replace the baseline', () => {
  for (const rows of [undefined, [...points, points[0]], points.slice(1),
    [points[1], ...points.slice(1)], [...points].reverse()]) {
    assert.throws(() => verifyArtifact('present', { ...base, points: rows }, clip, points))
  }
})

test('compare every reference field without printing changed text', () => {
  for (const key of Object.keys(points[0])) {
    const rows = [{ ...points[0], [key]: 'private text' }, ...points.slice(1)]
    assert.throws(() => verifyArtifact('present', { ...base, points: rows }, clip, points),
      error => error.message.endsWith(key) && !error.message.includes('private text'))
  }
})
