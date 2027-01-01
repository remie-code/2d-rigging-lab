import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { raisedArm } from './chin.mjs'

const work = process.argv[2]
const root = process.argv[3] ?? fileURLToPath(new URL('../../../../apps/runtime-player/assets/stage3d-motions/', import.meta.url))
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const unit = v => v.map(x => x / Math.hypot(...v))
const dot = (a, b) => a.reduce((sum, x, j) => sum + x * b[j], 0)
function at(keys, time) {
  const end = keys.findIndex(k => k.timeMs >= time)
  if (end < 0) return keys.at(-1).value
  if (!end) return keys[0].value
  const a = keys[end - 1], b = keys[end]
  const t = (time - a.timeMs) / (b.timeMs - a.timeMs)
  if (a.value.length !== 4) return a.value.map((x, j) => x * (1 - t) + b.value[j] * t)
  const u = unit(a.value), v = unit(b.value)
  const cos = dot(u, v)
  const theta = Math.acos(Math.min(1, Math.abs(cos)))
  if (theta < 1e-9) return u
  return unit(u.map((x, j) => x * Math.sin((1 - t) * theta) + v[j] * Math.sign(cos) * Math.sin(t * theta)))
}

const common = ['position.Hips', 'gaze.xy', 'gaze.weight', 'face.Blink', 'face.MouthSmile',
  'rotation.Hips', 'rotation.Spine', 'rotation.Chest', 'rotation.Neck', 'rotation.Head']
for (const side of ['L', 'R']) {
  for (const bone of ['Shoulder', 'UpperArm', 'LowerArm', 'Hand']) common.push('rotation.' + bone + '.' + side)
  for (const digit of ['Index', 'Middle', 'Ring', 'Little'])
    for (let joint = 1; joint <= 3; joint++) common.push('finger.' + digit + joint + '.' + side)
}
const ids = ['cinema-chin', 'cinema-lean', 'cinema-rest']
let count = 0, frames = 0, degrees = 0, mm = 0, face = 0, gaze = 0, contactError = 0
for (const [shot, id] of ids.entries()) {
  const clip = read(join(root, 'neutral', id + '.json'))
  assert.deepEqual([clip.id, clip.version, clip.kind, clip.durationMs, clip.weight, clip.cooldownMs],
    [id, 1, 'sustained', 25000, 1, 0])
  assert.deepEqual(clip.when, { attention: ['game'] })
  assert.deepEqual(clip.tracks.map(t => t.target).sort(), [...common, ...(shot ? [] : ['contact.chinRight'])].sort())
  const tracks = Object.fromEntries(clip.tracks.map(t => [t.target, t.keys]))
  for (const [target, keys] of Object.entries(tracks)) {
    const size = target.startsWith('rotation.') || target.startsWith('finger.') ? 4 :
      target === 'position.Hips' ? 3 : target === 'gaze.xy' ? 2 : 1
    assert.equal(keys[0].timeMs, 0)
    assert.equal(keys.at(-1).timeMs, target === 'gaze.weight' ? 0 : 25000)
    for (const [index, { value, timeMs }] of keys.entries()) {
      assert(!index || timeMs > keys[index - 1].timeMs)
      assert(value.length === size && value.every(Number.isFinite))
      if (size === 4) assert(Math.abs(Math.hypot(...value) - 1) < 1e-6)
      if (size < 3) assert(value.every(x => x >= (size === 1 ? 0 : -1) && x <= 1))
      count++
    }
  }
  assert.deepEqual(tracks['gaze.weight'], [{ timeMs: 0, value: [0] }])
  assert(tracks['gaze.xy'].every(k => k.value[0] === 0.28))
  for (let i = 0; i <= 750; i++) {
    const t = i / 30
    function smooth(start, end) {
      if (t <= start) return 0
      if (t >= end) return 1
      const u = (t - start) / (end - start)
      return 3 * u ** 2 - 2 * u ** 3
    }
    const expected = [0.05, 0.07 * smooth(1.53, 4.29) - 0.02 * smooth(17.9, 21.18), 0.065][shot]
    gaze = Math.max(gaze, Math.abs(at(tracks['gaze.xy'], t * 1000)[1] - expected))
    if (shot === 0) contactError = Math.max(contactError,
      Math.abs(at(tracks['contact.chinRight'], t * 1000)[0] - 0.8 * smooth(3.1, 4.12)))
  }
  // The old pose shifts weight once at the start and again near the end.
  // Check the long stationary portion; no breathing loop or screen input belongs here.
  for (const key of tracks['position.Hips']) {
    if (key.timeMs > 5000 && key.timeMs < 17500)
      assert(key.value.every((x, j) => Math.abs(x - at(tracks['position.Hips'], 10000)[j]) < 0.00002))
  }
  if (shot === 0) {
    const contact = tracks['contact.chinRight']
    assert.equal(at(contact, 3000)[0], 0)
    assert(Math.abs(at(contact, 3610)[0] - 0.4) < 0.002)
    assert.equal(at(contact, 4200)[0], 0.8)
    assert(contact.filter(k => k.timeMs >= 4200).every(k => k.value[0] === 0.8))
    assert.equal(at(contact, 30000)[0], 0.8)
  }
  if (!work) continue
  const { samples, number, rate } = read(join(work, 'sample-' + shot + '.json'))
  assert.deepEqual([number, rate, samples.length], [shot, 30, 751])
  for (const [i, sample] of samples.entries()) {
    const time = i * 1000 / rate
    for (const [name, value] of Object.entries(sample)) {
      if (name === 'gaze.xy') continue // replaced fixed Watch gaze, checked above
      if (name === 'face.EyeSmile') { assert.deepEqual(value, [0]); continue }
      const actual = at(tracks[name], time)
      if (value.length === 4) {
        const u = Math.min(1, Math.max(0, (time - 3100) / 1020))
        const pose = shot === 0 ? raisedArm(name, value, u * u * (3 - 2 * u)) : value
        const cos = Math.abs(dot(unit(pose), unit(actual)))
        degrees = Math.max(degrees, Math.acos(Math.min(1, cos)) * 360 / Math.PI)
      } else if (value.length === 3) {
        mm = Math.max(mm, Math.hypot(...actual.map((x, j) => x * 1.61796 - value[j])) * 1000)
      } else face = Math.max(face, Math.abs(actual[0] - value[0]))
    }
    frames++
  }
}
console.log({ clips: ids.length, keys: count, gaze, contactError, ...(work && { frames, degrees, mm, face }) })
assert(gaze < 0.00031 && contactError < 0.00031)
if (work) assert(degrees < 0.01 && mm < 0.017 && face < 0.00031)
