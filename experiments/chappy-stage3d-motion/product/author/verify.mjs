import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const read = path => JSON.parse(readFileSync(path, 'utf8'))
const work = process.argv[2]
const root = process.argv[3] ?? fileURLToPath(new URL('../../../../apps/runtime-player/assets/stage3d-motions/', import.meta.url))
const takes = read(new URL('../../catalog/takes.json', import.meta.url))
const hash = '28d2b144af622287b3c74e08d876c0709a2656f624e369a782d7bc1e4cb81c41'
const profile = read(join(root, 'profiles', hash + '.json'))
assert.equal(profile.version, 1)
assert.equal(profile.modelId, 'chappy-33-lite')
assert.equal(profile.sha256, hash)
assert.equal(profile.heightM, 1.61796)
assert.deepEqual(profile.rest, [])
assert.deepEqual(profile.legs.map(x => x.role).sort(), ['Foot.L', 'Foot.R', 'LowerLeg.L', 'LowerLeg.R'])
for (const { role, path } of profile.legs) assert(path.endsWith('/' + role))
const { headPointM, handPointM, wristRotation, elbowDirection } = profile.contacts.chinRight
assert(Math.abs(Math.hypot(...wristRotation) - 1) < 1e-5)
assert(Math.abs(Math.hypot(...elbowDirection) - 1) < 1e-5)
for (const point of [headPointM, handPointM]) assert(Math.hypot(...point) > 0.1 && Math.hypot(...point) < 0.15)

const names = ['Hips', 'Spine', 'Chest', 'Neck', 'Head']
const digits = []
for (const side of ['L', 'R']) {
  for (const arm of ['Shoulder', 'UpperArm', 'LowerArm', 'Hand']) names.push(arm + '.' + side)
  for (const digit of ['Index', 'Middle', 'Ring', 'Little'])
    for (const joint of [1, 2, 3]) digits.push(digit + joint + '.' + side)
}
const base = [...names.map(n => 'rotation.' + n), ...digits.map(n => 'finger.' + n),
  'position.Hips', 'gaze.xy', 'gaze.weight', 'face.Blink', 'face.MouthSmile']
const cases = [
  [10, 8000, 1540, 2200, 3410, 1370],
  [11, 8000, 1000, 2000, 1000, 1200],
  [19, 10000, 1100, 6750, 890, 1560, 'face.EyeSmile'],
  [34, 8000, 1470, 660, 30, 610, 'face.Startled'],
  [45, 8000, 1020, 2400, 100, 1100, 'contact.chinRight'],
  [47, 7300, 0, 2000, 1000, 1200, 'face.WrySmile']
]

const unit = v => v.map(x => x / Math.hypot(...v))
const product = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0)
function sample(keys, time) {
  const end = keys.findIndex(k => k.timeMs >= time)
  if (end < 0) return keys.at(-1).value
  if (end === 0) return keys[0].value
  const a = keys[end - 1], b = keys[end]
  const t = (time - a.timeMs) / (b.timeMs - a.timeMs)
  if (a.value.length !== 4) return a.value.map((x, j) => (1 - t) * x + t * b.value[j])
  const u = unit(a.value), v = unit(b.value)
  const cosine = product(u, v)
  const alpha = Math.acos(Math.min(1, Math.abs(cosine)))
  if (alpha < 1e-9) return u
  return unit(u.map((x, j) => x * Math.sin((1 - t) * alpha) + v[j] * Math.sign(cosine) * Math.sin(t * alpha)))
}

let checks = 0, frames = 0, degrees = 0, mm = 0, face = 0
for (const [number, duration, cue, hips, hold, release, extra] of cases) {
  const { clipId: id } = takes.find(t => t.id === number)
  const clip = read(join(root, 'speech', id + '.json'))
  assert.deepEqual([clip.version, clip.id, clip.kind, clip.durationMs], [1, id, 'speech', duration])
  assert.deepEqual([clip.entry.cueMs, clip.entry.hipsMs, clip.entry.holdMs, clip.entry.releaseMs],
    [cue, hips, hold, release])
  assert.deepEqual(clip.tracks.map(t => t.target).sort(), [...base, ...(extra ? [extra] : [])].sort())
  const curves = Object.fromEntries(clip.tracks.map(t => [t.target, t.keys]))
  for (const [name, keys] of Object.entries(curves)) {
    const size = name.startsWith('rotation.') || name.startsWith('finger.') ? 4 :
      name === 'position.Hips' ? 3 : name === 'gaze.xy' ? 2 : 1
    assert.equal(keys[0].timeMs, 0)
    assert.equal(keys.at(-1).timeMs, name === 'gaze.weight' ? 0 : duration)
    for (const [index, { timeMs, value }] of keys.entries()) {
      assert(index === 0 || timeMs > keys[index - 1].timeMs)
      assert(value.length === size && value.every(Number.isFinite))
      if (size === 4) assert(Math.abs(Math.hypot(...value) - 1) < 1e-6)
      if (size < 3) assert(value.every(x => x >= (size === 1 ? 0 : -1) && x <= 1))
      checks++
    }
  }
  assert.equal(curves['gaze.weight'][0].value[0], 1)
  assert(Math.max(...curves['face.Blink'].map(k => k.value[0])) > 0.9)
  if (extra) assert(Math.max(...curves[extra].map(k => k.value[0])) > 0.9)
  if (number === 45) {
    const contact = t => sample(curves[extra], t)[0]
    assert.equal(contact(2400), 0)
    assert(contact(2670) > 0.4 && contact(2670) < 0.6)
    assert.equal(contact(3600), 1)
    assert(contact(5535) > 0.4 && contact(5535) < 0.6)
    assert.equal(contact(5800), 0)
  }
  if (!work) continue
  const { samples, rate } = read(join(work, 'sample-' + number + '.json'))
  assert.equal(samples.length, duration * rate / 1000 + 1)
  for (const [i, original] of samples.entries()) {
    const t = i * 1000 / rate
    for (const [target, value] of Object.entries(original)) {
      const actual = curves[target] ? sample(curves[target], t) : [0]
      if (actual.length === 4) {
        const cos = Math.abs(product(unit(actual), unit(value)))
        degrees = Math.max(degrees, Math.acos(Math.min(1, cos)) * 360 / Math.PI)
      } else if (actual.length === 3) {
        mm = Math.max(mm, Math.hypot(...actual.map((x, j) => x * profile.heightM - value[j])) * 1000)
      } else {
        const fade = target === 'gaze.xy' ? 1 - original['face.Blink'][0] - original['face.EyeSmile'][0] : 1
        face = Math.max(face, Math.hypot(...actual.map((x, j) => x * fade - value[j])))
      }
    }
    frames++
  }
}
console.log({ clips: cases.length, keys: checks, ...(work && { frames, degrees, mm, faceOrContact: face }) })
if (work) assert(degrees < 0.0101 && mm < 0.017 && face < 0.00031)
