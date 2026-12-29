// Mixed audio is used only for offline annotation. Never pass these candidates
// directly to retrieval. Only the checked "you" subset enters the experiment.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_LOCAL_STT_MODELS_DIR, buildRecognizerConfig, resolveLocalSttModel,
} from '../../../agent/src/ears/local-stt/local-stt-engines.mjs'

const root = fileURLToPath(new URL('../tmp/stimuli/', import.meta.url))
const clips = JSON.parse(readFileSync(new URL('clips.json', import.meta.url)))
const { Vad, OfflineRecognizer } = createRequire(new URL('../../../agent/package.json', import.meta.url))('sherpa-onnx-node')
const sampleRate = 16000
const engine = 'zipformer'
const recognizer = new OfflineRecognizer(buildRecognizerConfig(engine, resolveLocalSttModel(engine).files, { threads: 2 }))

function candidates(clip, input) {
  const meta = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file',
    '-show_entries', 'stream=codec_type,start_time:format_tags=creation_time', '-of', 'json', resolve(input)]))
  const created = {
    arknights: '2026-12-21T23:10:44.000000Z', elden: '2026-12-16T14:30:51.000000Z', endfield: '2026-12-19T06:03:46.000000Z',
  }
  if (meta.format.tags.creation_time !== created[clip.clipId] ||
    !['audio', 'video'].every(type => meta.streams.some(s => s.codec_type === type && Number(s.start_time) === 0))) {
    throw new Error('Unexpected original recording or audio/video offset')
  }
  const audio = execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-nostdin', '-protocol_whitelist', 'file',
    '-ss', String(clip.startMs / 1000), '-i', resolve(input), '-map', '0:a:0', '-t', String(clip.durationMs / 1000),
    '-ac', '1', '-ar', String(sampleRate), '-f', 'f32le', '-'], { maxBuffer: 20_000_000 })
  const samples = new Float32Array(audio.buffer, audio.byteOffset, audio.length / 4)
  if (samples.length !== clip.durationMs * 16) throw new Error('Truncated audio')
  const vad = new Vad({
    sampleRate, numThreads: 1, provider: 'cpu',
    sileroVad: { model: join(DEFAULT_LOCAL_STT_MODELS_DIR, 'silero_vad.onnx'), threshold: 0.5,
      minSilenceDuration: 0.32, minSpeechDuration: 0.2, maxSpeechDuration: 16, windowSize: 512 },
  }, 30)
  const rows = []
  for (let i = 0; i < samples.length; i += 512) {
    const observed = Math.min(i + 512, samples.length)
    vad.acceptWaveform(samples.subarray(i, observed))
    if (observed === samples.length) vad.flush()
    while (!vad.isEmpty()) {
      const segment = vad.front()
      const startMs = Math.max(0, Math.floor(segment.start / 16))
      const endMs = Math.min(clip.durationMs, Math.ceil((segment.start + segment.samples.length) / 16))
      const stream = recognizer.createStream()
      const padded = new Float32Array(segment.samples.length + 9600)
      padded.set(segment.samples, 4800)
      stream.acceptWaveform({ samples: padded, sampleRate })
      recognizer.decode(stream)
      const text = recognizer.getResult(stream).text.trim()
      rows.push({ startMs, endMs, availableMs: Math.ceil(observed / 16), text })
      vad.pop()
    }
  }
  return rows
}

const inputs = process.argv.slice(2)
if (inputs.length !== clips.length) throw new Error('Pass three local recordings in clips.json order')
for (const [i, clip] of clips.entries()) {
  const dir = join(root, clip.clipId)
  mkdirSync(dir, { recursive: true })
  const rows = candidates(clip, inputs[i])
  writeFileSync(join(dir, 'candidates.json'), JSON.stringify(rows, null, 2))
  console.log(clip.clipId, rows.length, 'mixed speech segments')
}
