import assert from 'node:assert/strict'

const overlaps = (a, b) => a.startMs < b.endMs && b.startMs < a.endMs

// The two ASR passes are annotations, not speaker diarization. A compatible
// clock alone cannot authorize a transcript. Only a reviewed index can.
export function recover({ runs, candidates, decisions }, checks, reviewed, durationMs) {
  assert.equal(checks.length, runs.length)
  assert.equal(new Set(runs.map(r => r.fireId)).size, runs.length)
  const supplements = []
  const audit = runs.map((run, i) => {
    const { fireId, startMs, endMs } = run
    const check = checks[i]
    assert.equal(check.fireId, fireId)
    assert.equal(check.fromMs, Math.max(0, startMs - 250))
    assert.equal(check.throughMs, Math.min(durationMs, endMs + 352))
    const matches = decisions.filter(d => overlaps(run, d))
    const overlapsWith = matches.map(d => ({
      index: d.index, startMs: d.startMs, endMs: d.endMs, endDeltaMs: d.endMs - endMs,
      micDeltaMs: d.deltaMs, shared: runs.some(r => r !== run && overlaps(r, d)),
    }))
    const reasons = []
    if (startMs < 0 || endMs >= durationMs || check.throughMs >= durationMs) reasons.push('boundary')
    if (!matches.length) reasons.push('no-vad')
    const annotation = reviewed[fireId]
    // An earlier VAD may precede an independently checked final sentence.
    // Never stitch two VADs or let a shared/microphone segment through.
    const selected = annotation ? matches.find(d => d.index === annotation.index) : undefined
    const finalOnly = Boolean(annotation?.finalOnly)
    if (finalOnly) assert.ok(selected && selected === matches.at(-1))
    if (matches.length > 1 && !finalOnly) reasons.push('multiple-vad')
    if (overlapsWith.some(o => o.shared)) reasons.push('shared-vad')
    if (matches.some(d => d.deltaMs >= 300 && d.deltaMs <= 1100)) reasons.push('mic-match')
    if (matches.some(d => d.reason === 'boundary-or-empty')) reasons.push('partial-vad')
    const relevant = finalOnly ? [selected] : matches
    if (relevant.some(d => Math.abs(d.endMs - endMs) > 500)) reasons.push('uncertain-end')
    if (relevant.some(d => d.startMs < startMs - 750) && !finalOnly) reasons.push('early-onset')
    if (!annotation && !reasons.length) reasons.push('uncertain-transcript')
    if (annotation) {
      assert.deepEqual(reasons, [], `Incompatible timing for fire ${fireId}`)
      const d = selected
      assert.ok(d)
      assert.equal(d.reason, 'soul-or-overlap')
      assert.ok(check.text.trim())
      const candidate = candidates[d.index]
      const text = candidate.text.slice(annotation.offset ?? 0)
      assert.ok(text.trim())
      // Both independent windows must have closed. Wait an extra half second
      // after the later end as an alignment allowance, including for ELDEN.
      const finish = Math.max(endMs, d.endMs)
      const availableMs = Math.max(check.throughMs, d.availableMs, finish + 500)
      assert.ok(availableMs < durationMs)
      supplements.push({ fireId, speaker: 'soul', startMs: Math.max(d.startMs, check.fromMs), endMs: finish,
        availableMs, text, candidateIndex: d.index, partial: Boolean(annotation.offset || finalOnly) })
    }
    const status = annotation ? 'accepted' : matches.length ? 'held' : 'missing'
    return { fireId, startMs, endMs, status, reasons, overlapsWith, checkedThroughMs: check.throughMs }
  })
  assert.equal(supplements.length, Object.keys(reviewed).length)
  return { audit, supplements }
}
