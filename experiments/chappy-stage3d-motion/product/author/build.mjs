import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const read = path => JSON.parse(readFileSync(path, 'utf8'))
const work = process.argv[2]
assert(work, 'node build.mjs <Unity sample folder> [destination]')
const destination = process.argv[3] ?? fileURLToPath(new URL('../../../../apps/runtime-player/assets/stage3d-motions/', import.meta.url))
const takes = read(new URL('../../catalog/takes.json', import.meta.url))
const profile = read(join(work, 'profile.json'))
// BakeMesh(false) in the reference project already scales the vertices. Undo the
// extra TransformPoint scale around Portrait's origin. Garment is at unit scale.
const { Portrait, Garment } = read(join(work, 'heights.json'))
const portraitOriginY = -0.1482732
const crown = (Portrait[1] - portraitOriginY) / 1.1 + portraitOriginY
profile.heightM = +(crown - Garment[0]).toFixed(5)
assert.equal(profile.heightM, 1.61796, 'Check the 35-lite mesh and transform scale')
const round = x => +x.toFixed(7)
const normalized = v => {
  const length = Math.hypot(...v)
  return v.map(x => x / length)
}
const dot = (a, b) => a.reduce((sum, x, j) => sum + x * b[j], 0)

// Bound the error against every original frame, with the same interpolation as StageClip.
function error(a, b, t, original) {
  if (a.length !== 4) {
    const difference = original.map((x, j) => x - (a[j] + (b[j] - a[j]) * t))
    return Math.hypot(...difference) / (a.length === 3 ? 0.00001 : 0.0003)
  }
  const cosine = dot(a, b)
  const theta = Math.acos(Math.min(1, Math.abs(cosine)))
  const weight = u => theta < 1e-6 ? u : Math.sin(theta * u) / Math.sin(theta)
  const left = weight(1 - t), right = weight(t) * (cosine < 0 ? -1 : 1)
  const q = normalized(a.map((x, j) => x * left + b[j] * right))
  return 2 * Math.acos(Math.min(1, Math.abs(dot(original, q)))) * 180 / Math.PI / 0.01
}

function reduce(values, rate) {
  const keys = []
  function visit(first, last) {
    let worst = 1, split
    for (let i = first + 1; i < last; i++) {
      const e = error(values[first], values[last], (i - first) / (last - first), values[i])
      if (e > worst) { worst = e; split = i }
    }
    if (split !== undefined) {
      visit(first, split)
      visit(split, last)
    } else keys.push(first)
  }
  visit(0, values.length - 1)
  keys.push(values.length - 1)
  return keys.map(i => ({ timeMs: round(i * 1000 / rate), value: values[i].map(round) }))
}

// The prototype writes gaze after eye closure. The player composes it with live lids.
function restoreGaze(samples) {
  const gaze = samples.map(sample => {
    const open = 1 - sample['face.Blink'][0] - sample['face.EyeSmile'][0]
    assert(open >= -1e-6)
    return open < 1e-4 ? null : sample['gaze.xy'].map(x => x / open)
  })
  for (let i = 0; i < gaze.length; i++) {
    if (gaze[i]) continue
    let end = i
    while (!gaze[end]) { end++; assert(end < gaze.length) }
    const start = i - 1
    for (let j = i; j < end; j++)
      gaze[j] = gaze[start].map((x, axis) => x + (gaze[end][axis] - x) * (j - start) / (end - start))
    i = end
  }
  return gaze
}

mkdirSync(join(destination, 'profiles'), { recursive: true })
mkdirSync(join(destination, 'speech'), { recursive: true })
writeFileSync(join(destination, 'profiles', profile.sha256 + '.json'), JSON.stringify(profile, null, 2) + '\n')
for (const number of [10, 11, 19, 34, 45, 47]) {
  const raw = read(join(work, 'sample-' + number + '.json'))
  const { samples, rate, start, tempo, stance, hold, drop } = raw
  const { clipId: id } = takes.find(take => take.id === number)
  assert.equal(raw.number, number)
  const durationMs = (samples.length - 1) * 1000 / rate
  const ms = seconds => round(seconds * 1000)
  const entry = {
    cueMs: ms(start), hipsMs: ms(stance), trunkMs: ms(1.64 * tempo), neckMs: ms(1.2 * tempo),
    headMs: ms(0.94 * tempo), faceMs: ms(0.42 * tempo), fingersMs: ms(0.65 * tempo),
    holdMs: ms(hold), releaseMs: ms(drop)
  }
  const tracks = []
  for (const target of Object.keys(samples[0])) {
    const values = target === 'gaze.xy' ? restoreGaze(samples) : samples.map(s => s[target])
    if (target === 'face.EyeSmile' && values.every(v => v[0] === 0)) continue
    const keys = reduce(values.map(v => v.length === 4 ? normalized(v) :
      v.length === 3 ? v.map(x => x / profile.heightM) : v), rate)
    tracks.push({ target, keys })
  }
  tracks.push({ target: 'gaze.weight', keys: [{ timeMs: 0, value: [1] }] })
  const header = { version: 1, id, kind: 'speech', durationMs, entry }
  const json = JSON.stringify(header, null, 2).slice(0, -2) + ',\n  "tracks": [\n    ' +
    tracks.map(track => JSON.stringify(track)).join(',\n    ') + '\n  ]\n}\n'
  writeFileSync(join(destination, 'speech', id + '.json'), json)
  console.log(number, id, tracks.length, tracks.reduce((n, track) => n + track.keys.length, 0))
}
