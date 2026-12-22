// Independent checks on prepared assets. Run after prepare.mjs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { datasetRoot } from './dataset.mjs'
import { isMasked, sources } from './sources.mjs'

const root = datasetRoot(process.argv[2])
for (const name of Object.keys(sources)) {
  const path = join(root, name)
  const video = join(path, 'replay.mp4')
  const m = JSON.parse(await readFile(join(path, 'manifest.json')))
  const gray = await readFile(join(path, 'frames.gray'))
  const times = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
    '-show_frames', '-show_entries', 'frame=pts_time,width,height', '-of', 'json', video],
  { maxBuffer: 8 * 1024 * 1024 })).frames
  assert.equal(m.id, sources[name].id)
  assert.equal(m.startMs, sources[name].start * 1000)
  assert.equal(times.length, m.ptsUs.length)
  assert.equal(m.durationMs, times.length * 100)
  assert.equal(gray.length, times.length * 57600)
  let maxLagUs = 0
  let missing = 0
  times.forEach((frame, i) => {
    assert.equal(Number(frame.pts_time), i / 10)
    assert.deepEqual([frame.width, frame.height], [960, 540])
    if (m.ptsUs[i] === null) {
      missing++
      assert.ok(gray.subarray(i * 57600, (i + 1) * 57600).every(x => x === 0))
    } else {
      const lag = m.startMs * 1000 + i * 100000 - m.ptsUs[i]
      assert.ok(lag >= 0 && lag < 100000)
      maxLagUs = Math.max(maxLagUs, lag)
    }
  })
  // Seek independently. Do not re-use the preparer's crop or drawbox filters.
  const checks = []
  for (const tick of [0, Math.floor(times.length / 2), times.length - 1]) {
    const frame = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(tick / 10),
      '-i', video, '-frames:v', '1', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'])
    let error = 0, count = 0
    for (let y = 0; y < 180; y++) for (let x = 0; x < 320; x++) {
      const sample = gray[tick * 57600 + 320 * y + x]
      if (isMasked(Math.floor(x / 20), Math.floor(y / 20))) {
        assert.equal(sample, 0)
        continue
      }
      // Compare with a nearest pixel in the original replay. Area resizing
      // smooths edges, so the expected mean difference is small, not zero.
      const sx = 124 + Math.floor((x + 0.5) * 712 / 320)
      const sy = 12 + Math.floor((y + 0.5) * 400 / 180)
      error += Math.abs(sample - frame[sy * 960 + sx])
      count++
    }
    const mae = error / count
    assert.ok(mae < 15, name + ' replay mismatch at tick ' + tick + ', MAE=' + mae)
    checks.push({ tick, ptsUs: m.ptsUs[tick], mae: Number(mae.toFixed(2)) })
  }
  console.log({ name, frames: times.length, missing, maxLagUs, checks })
}
