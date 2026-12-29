import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { acceptedSpeech, auditSpeech, checkFrames } from './timeline.mjs'

// Zero-based mixed VAD indices checked against the game context. These are
// speaker annotations, independent of diary content. Recheck after any ASR change.
const annotations = {
  arknights: {
    start: '18:32:13.427', session: '2026-12-21T09-17-12-507Z',
    sha256: 'db9bfb948a4f1ceae31a99e32e8e9464d2d6ffdd4ffd1ab6c3b2dc9c8e91f731',
    reviewed: [1, 2, 3, 6, 12, 19, 20, 21, 22, 23, 24, 25, 26, 27, 29, 31, 33, 35, 36, 37, 43, 44, 45, 46, 47, 51, 53, 58],
  },
  elden: {
    start: '19:55:08.200', session: '2026-12-16T10-52-46-199Z',
    sha256: '3accbd8f924817ffec4768d5f2959743ed4f139d25dfa27f0230dc4d44445808',
    reviewed: [16, 19, 21, 24, 29, 33, 34, 40, 46, 48, 49, 54],
  },
  endfield: {
    start: '12:22:10.439', session: '2026-12-19T03-20-22-893Z',
    sha256: 'c55cad0d76e50dfc206e0a9e8cbd613768a557b588014e659ebeefae976ec88a',
    reviewed: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 15, 16, 19, 21, 23, 26, 27, 28, 29, 34, 41, 42, 43, 47, 48, 51, 52],
  },
}

const root = fileURLToPath(new URL('../tmp/stimuli/', import.meta.url))
const clips = JSON.parse(readFileSync(new URL('clips.json', import.meta.url)))
if (!process.argv[2]) throw new Error('Pass the local visual-intuition tmp directory')
for (const clip of clips) {
  const previous = resolve(process.argv[2], clip.clipId)
  const video = JSON.parse(readFileSync(join(previous, 'manifest.json')))
  checkFrames(clip, video)
  const local = join(root, clip.clipId)
  const rows = JSON.parse(readFileSync(join(local, 'candidates.json')))
  const annotation = annotations[clip.clipId]
  assert.equal(createHash('sha256').update(JSON.stringify(rows)).digest('hex'), annotation.sha256,
    'Mixed speech changed. Review speakers before reusing indices.')
  const events = readFileSync(new URL(`../../../agent/session-usage/${annotation.session}.jsonl`, import.meta.url), 'utf8')
    .trim().split(/\r?\n/).map(JSON.parse)
  const origin = Date.parse(clip.broadcastDate + 'T' + annotation.start + '+09:00') + clip.startMs
  const audit = auditSpeech(rows, events, origin, clip.durationMs, annotation.reviewed)
  const speech = acceptedSpeech(rows, audit.decisions)
  assert.equal(speech.length, annotation.reviewed.length, 'Unexpected session timing')
  writeFileSync(join(local, 'audit.json'), JSON.stringify(audit, null, 2))
  // Downstream vision and OCR see the same masked pictures as the player.
  // Widen the previous mask to include both avatars and the moving hat.
  execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-nostdin', '-y', '-protocol_whitelist', 'file',
    '-i', join(previous, 'replay.mp4'), '-map', '0:v:0', '-an', '-vf',
    'crop=704:400:128:12,drawbox=0:128:176:272:black:fill,drawbox=528:128:176:272:black:fill',
    '-fps_mode', 'passthrough', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-g', '1', '-threads', '4',
    '-preset', 'veryfast', '-tune', 'zerolatency', '-crf', '16', '-movflags', '+faststart', join(local, 'replay.mp4')])
  const manifest = { ...clip, stepMs: video.stepMs, ptsUs: video.ptsUs, speech }
  writeFileSync(join(local, 'manifest.json'), JSON.stringify(manifest, null, 2))
  console.log(clip.clipId, speech.length, '/', rows.length)
}
