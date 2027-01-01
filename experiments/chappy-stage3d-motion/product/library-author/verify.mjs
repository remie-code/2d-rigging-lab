import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const work = process.argv[2]
const root = fileURLToPath(new URL('../../../../apps/runtime-player/assets/stage3d-motions/', import.meta.url))
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const catalog = read(new URL('../../catalog/takes.json', import.meta.url))
const expected = read(new URL('../../expected.json', import.meta.url))
const timing = read(new URL('../../suite/timing.json', import.meta.url))
// Check the three separate expression envelopes against the original filming
// instructions, independent of the Editor adapter's transcription.
function wryEnvelope(id, frames) {
  const special = id === 49
  const source = readFileSync(new URL(special ? '../../Deflated.cs' : '../../WryTrio.cs', import.meta.url), 'utf8')
  const cues = special ? source.matchAll(/if\(i==(\d+)\)exp\.Response\.Set\(0,([.\d]+)f?,([.\d]+)f?\)/g) :
    source.split('\n').find(s => s.includes('if(k==' + id + '){Cue(')).matchAll(/Cue\((\d+),([.\d]+)f?,([.\d]+)f?\)/g)
  const events = new Map([...cues].map(([, i, amount, seconds]) => [+i, [+amount, +seconds]]))
  assert.equal(events.size, 5)
  let from = 0, current = 0, start = 0, target = 0, duration = 1
  return Array.from({ length: frames }, (_, i) => {
    if (events.has(i)) {
      from = current
      start = i
      const cue = events.get(i)
      target = cue[0]
      duration = cue[1]
    }
    const u = Math.min(1, (i - start + 1) / (duration * 40))
    current = from + (target - from) * u * u * (3 - 2 * u)
    return current
  })
}
const digest = text => createHash('sha256').update(text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n')).digest('hex')
const preserved = {
  10: '41957c10f59d9d234921207e4555a21189298ece51e7a32e5094c2e15bbebb26',
  11: '034545f7735d977cf27686acbf0ab2baf320990ad8af04736b85a62f0c3faaa5',
  19: '2e0919bfd798066d8a6a67dbe031308c22055c588d6ca151dd0f552856a2264d',
  34: 'd73d89a3ce8a8d0f0a852eaf0292e2caa9909000863d94836168e97e5d032818',
  45: 'ef836f561914455e1b5138a7f579ebe1d8616b3e36302e3091c4549a2f52b7e5',
  47: '0e3bdb33cbfaebb797d832da1d8155bb97bba6216337fce89d3f238c26848a65'
}
const required = ['rotation.Hips', 'rotation.Spine', 'rotation.Chest', 'rotation.Neck', 'rotation.Head',
  'position.Hips', 'gaze.xy', 'gaze.weight', 'face.Blink', 'face.MouthSmile']
for (const side of ['L', 'R']) {
  for (const arm of ['Shoulder', 'UpperArm', 'LowerArm', 'Hand']) required.push('rotation.' + arm + '.' + side)
  for (const digit of ['Index', 'Middle', 'Ring', 'Little'])
    for (const joint of [1, 2, 3]) required.push('finger.' + digit + joint + '.' + side)
}
const allowed = new Set([...required, 'face.WrySmile', 'face.Startled', 'face.EyeSmile'])
const unit = v => v.map(x => x / Math.hypot(...v))
const dot = (a, b) => a.reduce((sum, x, j) => sum + x * b[j], 0)
function sample(keys, timeMs) {
  if (!keys) return [0]
  const end = keys.findIndex(k => k.timeMs >= timeMs)
  if (end < 0) return keys.at(-1).value
  if (keys[end].timeMs === timeMs) return keys[end].value
  const a = keys[end - 1], b = keys[end]
  const t = (timeMs - a.timeMs) / (b.timeMs - a.timeMs)
  if (a.value.length !== 4) return a.value.map((x, j) => x * (1 - t) + b.value[j] * t)
  const u = unit(a.value), v = unit(b.value)
  const cosine = dot(u, v)
  const theta = Math.acos(Math.min(1, Math.abs(cosine)))
  if (theta < 1e-9) return u
  return unit(u.map((x, j) => x * Math.sin((1 - t) * theta) + Math.sign(cosine) * v[j] * Math.sin(t * theta)))
}

let count = 0, keysTotal = 0, framesTotal = 0, overlaps = 0
let degrees = 0, mm = 0, face = 0, gaze = 0
const extra = { WrySmile: [], Startled: [], EyeSmile: [] }
assert.equal(new Set(catalog.map(t => t.clipId)).size, 52)
for (const { id, clipId, frames, input, method } of catalog) {
  const file = join(preserved[id] ? root : process.argv[3] ?? root, 'speech', clipId + '.json')
  const text = readFileSync(file, 'utf8')
  if (preserved[id]) {
    assert.equal(digest(text), preserved[id], 'Changed W3 clip: ' + clipId)
    continue
  }
  const clip = JSON.parse(text)
  count++
  assert.deepEqual([clip.id, clip.version, clip.kind, clip.durationMs, clip.entry.cueMs],
    [clipId, 1, 'speech', frames * 25, 0])
  assert.equal(timing.find(t => t.id === id).duration, clip.durationMs)
  const tracks = Object.fromEntries(clip.tracks.map(t => [t.target, t.keys]))
  assert.equal(Object.keys(tracks).length, clip.tracks.length)
  for (const name of required) assert(tracks[name], clipId + ' missing ' + name)
  for (const role of Object.keys(extra)) if (tracks['face.' + role]) extra[role].push(id)
  for (const [name, keys] of Object.entries(tracks)) {
    assert(allowed.has(name), name)
    const size = name.startsWith('rotation.') || name.startsWith('finger.') ? 4 :
      name === 'position.Hips' ? 3 : name === 'gaze.xy' ? 2 : 1
    assert.equal(keys[0].timeMs, 0)
    assert.equal(keys.at(-1).timeMs, name === 'gaze.weight' ? 0 : clip.durationMs - 25)
    for (const [i, { value, timeMs }] of keys.entries()) {
      assert(!i || timeMs > keys[i - 1].timeMs)
      assert.equal(timeMs % 25, 0)
      assert(value.length === size && value.every(Number.isFinite))
      if (size === 4) assert(Math.abs(Math.hypot(...value) - 1) < 1e-6)
      if (size <= 2) assert(value.every(x => x <= 1 && x >= (size === 1 ? 0 : -1)))
      keysTotal++
    }
  }
  assert.deepEqual(tracks['gaze.weight'], [{ timeMs: 0, value: [1] }])
  if (method !== 'Act34.LibraryFilm') {
    const envelope = wryEnvelope(id, frames)
    for (const [i, weight] of envelope.entries())
      assert(Math.abs(sample(tracks['face.WrySmile'], i * 25)[0] - weight) < 0.00031, clipId + ' wry cue ' + i)
  }
  if (!work) continue
  const original = readFileSync(join(work, input), 'utf8')
  assert.equal(digest(original), expected[input])
  const rows = original.trim().split(/\r?\n/).map(line => line.split(' ').map(Number))
  const { number, rate, samples } = read(join(work, 'sample-' + id + '.json'))
  const expressions = read(join(work, 'expressions-' + id + '.json'))
  assert.deepEqual([number, rate, samples.length, expressions.length, rows.length], [id, 40, frames, frames, frames])
  for (const [i, s] of samples.entries()) {
    const at = name => sample(tracks[name], i * 25)
    const smile = at('face.EyeSmile')[0]
    const blink = at('face.Blink')[0] * (1 - smile)
    const visible = Math.max(0, 1 - blink - smile)
    if (s['face.Blink'][0] > 0 && s['face.EyeSmile'][0] > 0) overlaps++
    for (const [name, expected] of Object.entries(s)) {
      const actual = at(name)
      if (expected.length === 4) {
        const cosine = Math.abs(dot(unit(expected), unit(actual)))
        degrees = Math.max(degrees, 360 / Math.PI * Math.acos(Math.min(1, cosine)))
      } else if (expected.length === 3) {
        mm = Math.max(mm, 1000 * Math.hypot(...actual.map((x, j) => x * 1.61796 - expected[j])))
      } else if (name === 'gaze.xy') {
        gaze = Math.max(gaze, Math.hypot(...actual.map((x, j) => x * visible - expected[j])))
      } else face = Math.max(face, Math.abs((name === 'face.Blink' ? blink : actual[0]) - expected[0]))
    }
    const extraFace = method === 'Act34.LibraryFilm' ? rows[i].slice(27, 29) : expressions[i]
    face = Math.max(face, Math.abs(extraFace[0] - at('face.WrySmile')[0]), Math.abs(extraFace[1] - at('face.Startled')[0]))
    framesTotal++
  }
}
console.log({ count, keysTotal, extra, ...(work && { framesTotal, overlaps, degrees, mm, face, gaze }) })
assert.equal(count, 46)
if (work) {
  assert.deepEqual([framesTotal, overlaps], [9772, 9])
  assert(degrees < 0.01 && mm < 0.017 && face < 0.0004 && gaze < 0.0006)
}
