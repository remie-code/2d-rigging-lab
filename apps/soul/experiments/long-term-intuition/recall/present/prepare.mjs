import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { comparisonPoints, verifyArtifact } from '../contract/contract.mjs'
import { clips, digest, output, source } from './sources.mjs'
import { recover } from './recover.mjs'

// Lock annotations to the full inputs, including the two offline ASR passes.
// Values are zero-based Zipformer candidate indices, keyed by session fireId.
const annotations = {
  arknights: {
    hash: '3b0bc96aa45bf4bf2146df8f557e25232f960bb9c4e36d6f8167e1f77d3c9cdd',
    reviewed: { 45: { index: 15, offset: 4 }, 46: { index: 17 } },
  },
  elden: {
    hash: '01a20ea148b55fda7b46fb2f9ef0ebd2b23355e7dde0fad68871b7ec9d8f9082',
    reviewed: {
      130: { index: 11 }, 133: { index: 17, offset: 8 }, 134: { index: 20 },
      138: { index: 31, finalOnly: true }, 143: { index: 47 },
      144: { index: 53, offset: 10, finalOnly: true },
    },
  },
  endfield: {
    hash: '5f5b7354539efc7d2454f199613ab041e4a455aa840aed91a9076ab02be6f3ce',
    // Only the final complete sentence is shared in candidate 24.
    reviewed: { 40: { index: 24, offset: 33 }, 45: { index: 40 } },
  },
}

for (const clip of clips) {
  const { clipId, broadcastDate, durationMs } = clip
  const input = source(clip)
  const checks = JSON.parse(readFileSync(join(output, `${clipId}.audio.json`)))
  const { hash, reviewed } = annotations[clipId]
  assert.equal(digest([input, checks]), hash, 'Recheck speaker, timing and text before reusing annotations')
  const points = comparisonPoints(clip, { ...clip, speech: input.speech })
  const { audit, supplements } = recover(input, checks, reviewed, durationMs)
  const artifact = {
    schemaVersion: 1, clipId, broadcastDate, version: digest([hash, audit, supplements]),
    evidence: [`stimuli/clips.json#${clipId}`, `recording:${clip.videoId}@${clip.startMs}ms`,
      ...['manifest', 'audit', 'candidates'].map(n => `tmp/stimuli/${clipId}/${n}.json`),
      `../../agent/session-usage/${input.session}.jsonl`, `tmp/recall/present/${clipId}.audio.json`],
    missing: ['partial-transcripts', ...audit.filter(a => a.status !== 'accepted')
      .map(a => `fire:${a.fireId}:${a.status}:${a.reasons.join(',')}`)],
    clock: { recordingStartJst: input.start, estimated: clipId === 'elden' },
    points, supplements, audit,
  }
  verifyArtifact('present', artifact, clip, points)
  writeFileSync(join(output, `${clipId}.json`), JSON.stringify(artifact, null, 2))
  console.log(clipId, points.length, 'points,', supplements.length, 'accepted of', audit.length)
  for (const seconds of [15, 30, 60]) {
    const covered = points.filter(p => supplements.some(s =>
      s.availableMs <= p.availableMs && s.availableMs > p.availableMs - seconds * 1000))
    console.log(seconds, 's:', covered.length, 'points')
  }
}
