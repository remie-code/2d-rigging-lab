// Offline cross-check against the original recordings. No audio is persisted.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { buildRecognizerConfig, resolveLocalSttModel } from '../../../../agent/src/ears/local-stt/local-stt-engines.mjs'
import { clips, digest, output, source } from './sources.mjs'

const inputs = process.argv.slice(2)
assert.equal(inputs.length, clips.length, 'Pass the three original local recordings in clips.json order')
const { OfflineRecognizer } = createRequire(new URL('../../../../agent/package.json', import.meta.url))('sherpa-onnx-node')
const recognizer = new OfflineRecognizer(buildRecognizerConfig('parakeet', resolveLocalSttModel('parakeet').files, { threads: 2 }))
mkdirSync(output, { recursive: true })
for (const [i, clip] of clips.entries()) {
  const { runs, creationTime } = source(clip)
  const file = resolve(inputs[i])
  const meta = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file',
    '-show_entries', 'stream=codec_type,start_time:format_tags=creation_time', '-of', 'json', file]))
  assert.equal(meta.format.tags.creation_time, creationTime)
  for (const type of ['audio', 'video']) assert.ok(meta.streams.some(s => s.codec_type === type && Number(s.start_time) === 0))
  const bytes = execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-nostdin', '-protocol_whitelist', 'file',
    '-ss', String(clip.startMs / 1000), '-i', file, '-map', '0:a:0', '-t', String(clip.durationMs / 1000),
    '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'], { maxBuffer: 20_000_000 })
  assert.equal(bytes.length, clip.durationMs * 16 * 4)
  const audio = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4)
  const checks = runs.map(({ fireId, startMs, endMs }) => {
    const fromMs = Math.max(0, startMs - 250)
    const throughMs = Math.min(clip.durationMs, endMs + 352)
    const window = audio.subarray(fromMs * 16, throughMs * 16)
    const samples = new Float32Array(window.length + 9600)
    samples.set(window, 4800)
    const stream = recognizer.createStream()
    stream.acceptWaveform({ samples, sampleRate: 16000 })
    recognizer.decode(stream)
    return { fireId, fromMs, throughMs, text: recognizer.getResult(stream).text.trim() }
  })
  writeFileSync(join(output, `${clip.clipId}.audio.json`), JSON.stringify(checks, null, 2))
  console.log(clip.clipId, checks.length, digest(checks))
}
