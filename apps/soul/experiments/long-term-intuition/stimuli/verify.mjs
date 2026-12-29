import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { atTime } from './timeline.mjs'

const root = fileURLToPath(new URL('../tmp/stimuli/', import.meta.url))
const clips = JSON.parse(readFileSync(new URL('clips.json', import.meta.url)))
const inputs = process.argv.slice(2)
if (inputs.length !== clips.length) throw new Error('Pass three local recordings in clips.json order')
function ffmpeg(args) {
  return execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-xerror', '-protocol_whitelist', 'file', ...args],
    { maxBuffer: 4 * 1024 * 1024 })
}

for (const [i, clip] of clips.entries()) {
  const dir = join(root, clip.clipId)
  const video = join(dir, 'replay.mp4')
  const m = JSON.parse(readFileSync(join(dir, 'manifest.json')))
  const audit = JSON.parse(readFileSync(join(dir, 'audit.json')))
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries',
    'stream=codec_type,width,height:frame=pts_time,key_frame', '-of', 'json', video], { maxBuffer: 4 * 1024 * 1024 }))
  assert.deepEqual(probe.streams.map(s => [s.codec_type, s.width, s.height]), [['video', 704, 400]])
  assert.equal(probe.frames.length, 3000)
  assert.equal(m.ptsUs.length, 3000)
  assert.equal(m.clipId, clip.clipId)
  assert.equal(m.startMs, clip.startMs)
  assert.equal(m.durationMs, 300000)
  assert.equal(m.broadcastDate, clip.broadcastDate)
  let maxLagUs = 0
  for (const [tick, frame] of probe.frames.entries()) {
    assert.equal(Number(frame.pts_time), tick / 10)
    assert.equal(frame.key_frame, 1)
    const lag = (clip.startMs + tick * 100) * 1000 - atTime(m, tick * 100).ptsUs
    assert.ok(lag >= 0 && lag < 100000)
    maxLagUs = Math.max(maxLagUs, lag)
  }
  const stats = ffmpeg(['-i', video, '-filter_complex',
    'split=2[a][b];[a]crop=176:272:0:128[left];[b]crop=176:272:528:128[right];' +
    '[left][right]hstack,signalstats,metadata=mode=print:key=lavfi.signalstats.YMAX:file=-', '-f', 'null', '-'])
  const luma = Array.from(stats.toString().matchAll(/YMAX=(\d+)/g), match => Number(match[1]))
  assert.equal(luma.length, 3000)
  assert.ok(Math.max(...luma) <= 20, 'Non-black pixels in avatar masks')
  const mae = []
  for (const tick of [0, 1500, 2999]) {
    const region = 'crop=352:400:176:0'
    const gray = (input, seek, filter) => ffmpeg(['-ss', String(seek), '-i', input, '-frames:v', '1',
      '-vf', filter, '-pix_fmt', 'gray', '-f', 'rawvideo', '-'])
    const actual = gray(video, tick / 10, region)
    // Compare directly to the video carrying the audio, before the old replay pass.
    const original = gray(resolve(inputs[i]), m.ptsUs[tick] / 1e6 - 0.002, 'scale=960:540,crop=352:400:304:12')
    assert.equal(actual.length, 352 * 400)
    assert.equal(original.length, actual.length)
    const error = actual.reduce((n, y, j) => n + Math.abs(y - original[j]), 0) / actual.length
    assert.ok(error < 8, 'Wrong archive or frame at tick ' + tick + ', MAE=' + error)
    mae.push(Number(error.toFixed(2)))
  }
  assert.ok(m.speech.length > 0)
  for (const s of m.speech) {
    assert.equal(s.speaker, 'you')
    assert.ok(!atTime(m, s.availableMs - 1).speech.includes(s))
    assert.ok(atTime(m, s.availableMs).speech.includes(s))
    assert.ok(!audit.soul.some(r => r.startMs - 500 < s.endMs && s.startMs < r.endMs + 500))
  }
  const endDeltas = audit.soul.filter(s => s.startMs >= 0 && s.endMs <= clip.durationMs).map(s => {
    const row = audit.decisions.filter(d => d.startMs < s.endMs && d.endMs > s.startMs).at(-1)
    return row ? row.endMs - s.endMs : null
  })
  console.log(clip.clipId, { maxLagUs, maxMaskY: Math.max(...luma), mae, speech: m.speech.length, endDeltas })
}
