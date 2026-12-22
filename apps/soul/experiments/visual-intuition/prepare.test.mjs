import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { prepare } from './prepare.mjs'
import { captureWriter } from './capture-writer.mjs'
import { cellRect, frameTimes, isMasked, sources } from './sources.mjs'

const root = fileURLToPath(new URL('./tmp/', import.meta.url))
async function workspace(t) {
  await mkdir(root, { recursive: true })
  const dir = await mkdtemp(join(root, 'test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

function movie(path, rate, seconds, filter) {
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i',
    `color=black:s=960x540:r=${rate}:d=${seconds}`, '-vf', filter,
    '-fps_mode', 'passthrough', '-c:v', 'ffv1', path])
}

test('capture boundary validates indices, metadata and JPEG before exclusive writes', async t => {
  const dir = await workspace(t)
  const samples = []
  const save = captureWriter(dir, 300, samples)
  const jpeg = size => 'data:image/jpeg;base64,' + execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi',
    '-i', 'color=black:s=' + size, '-frames:v', '1', '-c:v', 'mjpeg', '-f', 'image2pipe', '-']).toString('base64')
  const data = jpeg('960x540')
  for (const tick of [-1, 0.1, '0', '../other', 300, NaN, null]) {
    await assert.rejects(save(tick, 300, 1280, data), /Invalid capture tick/)
  }
  for (const image of [null, 'data:image/jpeg;base64,' + 'a'.repeat(1500000), data.replace('jpeg', 'png'),
    'data:image/jpeg;base64,AAAA', data.slice(0, -4), jpeg('480x270')]) {
    await assert.rejects(save(0, 300, 1280, image), /Invalid JPEG/)
  }
  await assert.rejects(save(0, 300.1, 1280, data), /metadata/)
  await assert.rejects(save(0, 300, 0, data), /metadata/)
  const first = save(0, 300, 1280, data)
  await assert.rejects(save(0, 300, 1280, data), /Duplicate/)
  await first
  await assert.rejects(captureWriter(dir, 300, [])(0, 300, 1280, data), /EEXIST/)
  await save(299, 329.9, 1280, data)
  assert.deepEqual(samples[299], { pts: 329.9, width: 1280 })
})

test('three archive clocks, non-overlapping masks and coordinate conversion', () => {
  assert.deepEqual(Object.values(sources).map(s => s.start), [300, 3710, 700])
  assert.deepEqual(cellRect(0, 0), { x: 124, y: 12, width: 44.5, height: 400 / 9 })
  const last = cellRect(15, 8)
  assert.equal(last.x + last.width, 836)
  assert.equal(last.y + last.height, 412)
  assert.equal(Array.from({ length: 144 }, (_, i) => i).filter(i => isMasked(i % 16, Math.floor(i / 16))).length, 36)
  assert.equal(isMasked(12, 3), false)
  assert.equal(isMasked(13, 3), true)
})

test('past-only sampling, exact boundary, missing frame and recovery', () => {
  const prefix = [900000, 1050000, 1100001, 1400000]
  assert.deepEqual(frameTimes(1, 0.6, prefix), [null, 1050000, 1100001, null, 1400000, null])
  assert.deepEqual(frameTimes(1, 0.6, [...prefix, 1500001]), frameTimes(1, 0.6, prefix))
})

test('invalid source, future time, offset and empty interval fail without publishing', async t => {
  const dir = await workspace(t)
  const out = join(dir, 'invalid')
  const write = id => writeFile(join(dir, 'capture.json'), JSON.stringify({
    id, start: 300, duration: 30, samples: [{ pts: 300.000001 }],
  }))
  await write('wrong')
  await assert.rejects(prepare('arknights', dir, 0, out), /source or range/)
  await write('vkh4GyY60zQ')
  await assert.rejects(prepare('arknights', dir, 0, out), /sample PTS/)
  const input = join(dir, 'short.mkv')
  movie(input, 10, 0.5, 'null')
  await assert.rejects(prepare('arknights', input, 301, out), /origin/)
  await assert.rejects(prepare('arknights', input, 0, out), /No samples/)
})

test('variable PTS, gap and recovery keep their indices and future pixels cannot affect earlier frames', async t => {
  const dir = await workspace(t)
  const results = []
  for (const color of ['white', 'black']) {
    const input = join(dir, color + '.mkv')
    const output = join(dir, color)
    movie(input, 20, 0.6,
      `drawbox=0:0:960:540:white:fill,drawbox=0:0:960:540:${color}:fill:enable='gte(n,7)',select='eq(n,0)+eq(n,1)+eq(n,3)+gte(n,7)'`)
    const m = await prepare('arknights', input, 300, output)
    assert.deepEqual(m.ptsUs, [300000000, 300050000, 300150000, null, 300400000, 300500000])
    const gray = await readFile(join(output, 'frames.gray'))
    assert.equal(gray.length, 6 * 57600)
    assert.ok(gray[2 * 57600 + 160] >= 240)
    assert.equal(gray[3 * 57600 + 160], 0)
    assert.equal(gray[100 * 320 + 20], 0)
    assert.equal(gray[100 * 320 + 300], 0)
    results.push(gray)
  }
  assert.ok(results[0].subarray(0, 4 * 57600).equals(results[1].subarray(0, 4 * 57600)))
  assert.ok(!results[0].equals(results[1]))
})

test('five-minute clip preserves start, middle and last positions in replay and observations', async t => {
  const dir = await workspace(t)
  const input = join(dir, 'source.mkv')
  const output = join(dir, 'output')
  // The file begins 2 s before the requested interval. Guides outside the
  // game and under an avatar must remain visible only in the replay.
  const markers = [[0, 145, 34, 10, 10], [1500, 502, 212, 170, 90], [2999, 814, 122, 310, 50]]
  movie(input, 10, 302.1, ['drawbox=0:0:60:540:white:fill', 'drawbox=135:300:24:24:white:fill',
    ...markers.map(([tick, x, y]) => `drawbox=${x-10}:${y-10}:20:20:white:fill:enable='eq(n,${tick + 20})'`),
  ].join(','))
  const m = await prepare('elden', input, 3708, output)
  assert.equal(m.startMs, 3710000)
  assert.equal(m.durationMs, 300000)
  const gray = await readFile(join(output, 'frames.gray'))
  assert.equal(gray.length, 3000 * 57600)
  for (const [tick, x, y, u, v] of markers) {
    const video = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(tick / 10), '-i', join(output, 'replay.mp4'),
      '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'])
    assert.equal(m.ptsUs[tick], 3710000000 + tick * 100000)
    assert.ok(video[960 * y + x] > 230 && video[960 * 312 + 147] > 230)
    const sample = gray.subarray(tick * 57600, (tick + 1) * 57600)
    assert.ok(sample[320 * v + u] > 230)
    assert.equal(sample[320 * 135 + 10], 0)
    assert.ok(sample[320 * 30] < 10)
  }
})
