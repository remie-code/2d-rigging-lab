import assert from 'node:assert/strict'

const counts = { arknights: 28, elden: 12, endfield: 29 }
const nonempty = value => typeof value === 'string' && value.trim().length > 0

export function comparisonPoints(clip, manifest) {
  const { clipId, durationMs } = clip
  for (const key of ['clipId', 'broadcastDate', 'videoId', 'startMs', 'durationMs']) {
    assert.ok(manifest[key] === clip[key], `${clipId} manifest.${key}`)
  }
  assert.ok(Array.isArray(manifest.speech) && manifest.speech.length === counts[clipId],
    `${clipId} speech count`)
  return manifest.speech.map(({ startMs, endMs, availableMs, speaker, text }, index) => {
    const pointId = `${clipId}:${index}`
    assert.ok([startMs, endMs, availableMs].every(Number.isSafeInteger) &&
      0 <= startMs && startMs < endMs && endMs <= availableMs && availableMs < durationMs,
      `${pointId} time`)
    assert.ok(!index || availableMs >= manifest.speech[index - 1].availableMs, `${pointId} order`)
    assert.ok(speaker === 'you' && nonempty(text), `${pointId} speech`)
    return { pointId, startMs, endMs, availableMs, speaker, text }
  })
}

export function verifyArtifact(side, artifact, clip, points) {
  assert.ok(side === 'past' || side === 'present', 'Unknown side')
  const label = `${side}/${clip.clipId}`
  assert.ok(artifact.schemaVersion === 1, `${label} schemaVersion`)
  for (const key of ['clipId', 'broadcastDate']) {
    assert.ok(artifact[key] === clip[key], `${label} ${key}`)
  }
  assert.ok(nonempty(artifact.version), `${label} version`)
  for (const key of ['evidence', 'missing']) {
    assert.ok(Array.isArray(artifact[key]) && artifact[key].every(nonempty), `${label} ${key}`)
  }
  assert.ok(artifact.evidence.length > 0, `${label} evidence`)
  if (side === 'past') return

  assert.ok(Array.isArray(artifact.points) && artifact.points.length === points.length, `${label} point count`)
  for (const [index, expected] of points.entries()) {
    for (const [key, value] of Object.entries(expected)) {
      // Keep the transcript out of assertion output.
      assert.ok(artifact.points[index]?.[key] === value, `${label} ${expected.pointId} ${key}`)
    }
  }
}
