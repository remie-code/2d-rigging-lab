import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const work = process.argv[2]
assert(work, 'node build.mjs <Unity work folder> [motion root]')
const root = fileURLToPath(new URL('../../../../apps/runtime-player/assets/stage3d-motions/', import.meta.url))
const read = file => JSON.parse(readFileSync(file, 'utf8'))
const catalog = read(new URL('../../catalog/takes.json', import.meta.url))
const preserved = new Set([10, 11, 19, 34, 45, 47])
const takes = catalog.filter(take => !preserved.has(take.id))
assert.equal(takes.length, 46)
assert.equal(new Set(catalog.map(t => t.clipId)).size, 52)
const model = read(join(work, 'model.stage3d.json'))
const profile = read(join(root, 'profiles', model.sha256 + '.json'))
assert.equal(profile.sha256, model.sha256)
assert.equal(profile.heightM, 1.61796)
const destination = join(process.argv[3] ?? root, 'speech')
const round = value => +value.toFixed(7)

// All old single takes start at frame zero. Borrow only the transition speeds
// from the approved W3 performances, never the cue into a different recording.
const template = number => read(join(root, 'speech', catalog.find(t => t.id === number).clipId + '.json')).entry
const regular = template(11), quick = template(34), wry = template(47)
function entryFor(id) {
  const accent = [6, 23, 29].includes(id) || (id >= 35 && id <= 41)
  return { ...(accent ? quick : id >= 48 ? wry : regular), cueMs: 0 }
}

// Use the shortest sign convention and a conservative chord bound. Test the
// result separately with slerp at all 40 Hz sample times.
function keys(values) {
  const size = values[0].length
  const limit = size === 4 ? 0.00007 : size === 3 ? 0.00001 : 0.0003
  const result = []
  const key = i => ({ timeMs: i * 25, value: values[i].map(round) })
  function visit(a, b) {
    let split, worst = limit
    for (let i = a + 1; i < b; i++) {
      const t = (i - a) / (b - a)
      const error = Math.hypot(...values[i].map((x, j) => x - values[a][j] * (1 - t) - values[b][j] * t))
      if (error > worst) { split = i; worst = error }
    }
    if (split === undefined) result.push(key(a))
    else { visit(a, split); visit(split, b) }
  }
  visit(0, values.length - 1)
  result.push(key(values.length - 1))
  return result
}

function gazeFor(samples, score) {
  if (score) return score.map(row => [row[3] - 0.1, row[4] - 0.23])
  // WryTrio and Deflated expose only the final lid-masked gaze.
  const points = samples.map(s => {
    const open = 1 - s['face.Blink'][0] - s['face.EyeSmile'][0]
    return open > 0.0001 ? s['gaze.xy'].map(value => value / open) : null
  })
  for (let i = 0; i < points.length; i++) {
    if (points[i]) continue
    const left = i - 1
    while (i < points.length && !points[i]) i++
    assert(left >= 0 && i < points.length)
    for (let j = left + 1; j < i; j++)
      points[j] = points[left].map((x, k) => x + (points[i][k] - x) * (j - left) / (i - left))
  }
  return points
}

function build(take) {
  const { id, frames, clipId } = take
  const { samples, number, rate } = read(join(work, 'sample-' + id + '.json'))
  const expressions = read(join(work, 'expressions-' + id + '.json'))
  assert.deepEqual([number, rate, samples.length, expressions.length], [id, 40, frames, frames])
  const score = take.method === 'Act34.LibraryFilm' ?
    readFileSync(join(work, take.input), 'utf8').trim().split(/\r?\n/).map(line => line.split(' ').slice(0, 29).map(Number)) : null
  if (score) assert.equal(score.length, frames)
  const tracks = []
  function add(target, values) {
    if (['face.WrySmile', 'face.Startled', 'face.EyeSmile'].includes(target) && values.every(v => v[0] === 0)) return
    tracks.push({ target, keys: keys(values) })
  }
  for (const name of Object.keys(samples[0])) {
    if (name === 'gaze.xy') { add(name, gazeFor(samples, score)); continue }
    let previous
    add(name, samples.map(s => {
      const value = s[name]
      if (name === 'position.Hips') return value.map(v => v / profile.heightM)
      if (name === 'face.Blink') {
        // act.py has already attenuated these blinks once. Undo it so the
        // player's live overlap with EyeSmile restores the old blend.
        const budget = 1 - s['face.EyeSmile'][0]
        return [budget > 0 ? Math.min(1, value[0] / budget) : 0]
      }
      if (value.length !== 4) return value
      const flip = previous && previous.reduce((sum, x, j) => sum + x * value[j], 0) < 0
      const length = Math.hypot(...value) * (flip ? -1 : 1)
      previous = value.map(x => x / length)
      return previous
    }))
  }
  add('face.WrySmile', expressions.map(([x]) => [x]))
  add('face.Startled', expressions.map(([, x]) => [x]))
  tracks.push({ target: 'gaze.weight', keys: [{ timeMs: 0, value: [1] }] })
  const header = { version: 1, id: clipId, kind: 'speech', durationMs: frames * 25, entry: entryFor(id) }
  return JSON.stringify(header, null, 2).slice(0, -2) + ',\n  "tracks": [\n    ' +
    tracks.map(t => JSON.stringify(t)).join(',\n    ') + '\n  ]\n}\n'
}

const files = takes.map(take => [take.clipId, build(take)])
mkdirSync(destination, { recursive: true })
for (const [id, text] of files) writeFileSync(join(destination, id + '.json'), text)
console.log('W5', files.length, 'clips,', takes.reduce((n, t) => n + t.frames, 0), 'frames')
