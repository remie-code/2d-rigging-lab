import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { acceptedSpeech, auditSpeech } from '../../stimuli/timeline.mjs'

export const output = fileURLToPath(new URL('../../tmp/recall/present/', import.meta.url))
export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const clips = JSON.parse(readFileSync(new URL('../../stimuli/clips.json', import.meta.url)))

// Same anchors and original file creation times as stimuli/prepare and transcribe.
const recordings = {
  arknights: ['18:32:13.427', '2026-12-21T09-17-12-507Z', '2026-12-21T23:10:44.000000Z'],
  elden: ['19:55:08.200', '2026-12-16T10-52-46-199Z', '2026-12-16T14:30:51.000000Z'],
  endfield: ['12:22:10.439', '2026-12-19T03-20-22-893Z', '2026-12-19T06:03:46.000000Z'],
}

export function source(clip) {
  const [start, session, creationTime] = recordings[clip.clipId]
  const get = name => JSON.parse(readFileSync(new URL(
    `../../tmp/stimuli/${clip.clipId}/${name}.json`, import.meta.url)))
  const manifest = get('manifest')
  for (const [key, value] of Object.entries(clip)) assert.equal(manifest[key], value)
  const candidates = get('candidates')
  const audit = get('audit')
  const events = readFileSync(new URL(`../../../../agent/session-usage/${session}.jsonl`, import.meta.url), 'utf8')
    .trim().split(/\r?\n/).map(JSON.parse)
  const origin = Date.parse(clip.broadcastDate + 'T' + start + '+09:00') + clip.startMs
  const accepted = audit.decisions.filter(d => d.reason === 'accepted').map(d => d.index)
  assert.deepEqual(auditSpeech(candidates, events, origin, clip.durationMs, accepted), audit)
  assert.deepEqual(acceptedSpeech(candidates, audit.decisions), manifest.speech)
  const runs = audit.soul.map(({ startMs, endMs }) => {
    const starts = events.filter(e => e.type === 'latency' && e.spoken && e.wallTimeMs === origin + startMs)
    assert.equal(starts.length, 1)
    const { fireId } = starts[0]
    assert.ok(events.some(e => e.type === 'fire' && e.fireId === fireId && e.wallTimeMs === origin + endMs))
    return { fireId, startMs, endMs }
  })
  return { session, start, creationTime, candidates, runs, speech: manifest.speech, decisions: audit.decisions }
}
