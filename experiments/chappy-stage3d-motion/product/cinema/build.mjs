import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { follow, raisedArm } from './chin.mjs'

const work = process.argv[2]
assert(work, 'node build.mjs <Unity work folder> [motion root]')
const root = fileURLToPath(new URL('../../../../apps/runtime-player/assets/stage3d-motions/', import.meta.url))
const destination = join(process.argv[3] ?? root, 'neutral')
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const { sha256 } = read(join(work, 'model.stage3d.json'))
const profile = read(join(root, 'profiles', sha256 + '.json'))
assert.equal(profile.heightM, 1.61796)
assert.equal(profile.sha256, sha256)

const poses = [
  ['cinema-chin', '右手を顎に添え、少し首を傾けて画面を見続ける。'],
  ['cinema-lean', '画面に引き込まれて身を乗り出し、顎を上げたまま少し力を抜く。'],
  ['cinema-rest', '両腕を下ろして立ち、画面を見ながらゆっくり重心を移す。']
]
const entry = {
  cueMs: 0, hipsMs: 2000, trunkMs: 1640, neckMs: 1200, headMs: 940,
  faceMs: 420, fingersMs: 650, holdMs: 0, releaseMs: 1000
}
const round = x => +x.toFixed(7)
function ease(t, start, end) {
  const u = Math.min(1, Math.max(0, (t - start) / (end - start)))
  return u * u * (3 - 2 * u)
}

// Subdivide until the chord fits the sampled vectors. A conservative chord
// tolerance also splits long arcs. The verification pass uses spherical interpolation.
function compress(values) {
  const keys = []
  const size = values[0].length
  const tolerance = size === 4 ? 0.00007 : size === 3 ? 0.00001 : 0.0003
  const key = i => ({ timeMs: round(i * 1000 / 30), value: values[i].map(round) })
  function section(a, b) {
    let worst = tolerance, split
    for (let i = a + 1; i < b; i++) {
      const t = (i - a) / (b - a)
      const distance = Math.hypot(...values[i].map((x, j) => x - (1 - t) * values[a][j] - t * values[b][j]))
      if (distance > worst) { worst = distance; split = i }
    }
    if (split !== undefined) {
      section(a, split)
      section(split, b)
    } else keys.push(key(a))
  }
  section(0, values.length - 1)
  keys.push(key(values.length - 1))
  return keys
}

mkdirSync(destination, { recursive: true })
for (const [shot, [id, description]] of poses.entries()) {
  const { samples, rate, number } = read(join(work, 'sample-' + shot + '.json'))
  assert.deepEqual([number, rate, samples.length], [shot, 30, 751])
  const tracks = []
  const reach = samples.map((_, i) => ease(i / rate, 3.1, 4.12))
  const track = (target, values) => tracks.push({ target, keys: compress(values) })
  for (const target of Object.keys(samples[0])) {
    // Watch's old fixed eye path was superseded by ScreenFilm and AudienceFilm.
    if (target === 'gaze.xy' || target === 'face.EyeSmile') continue
    track(target, samples.map((s, i) => {
      const v = shot === 0 ? raisedArm(target, s[target], reach[i]) : s[target]
      if (v.length === 4) return v.map(x => x / Math.hypot(...v))
      if (target === 'position.Hips') return v.map(x => x / profile.heightM)
      return v
    }))
  }
  // The unreactive eyes start at (0.28, -0.14). The C framing adds 0.14 to Y.
  track('gaze.xy', samples.map((_, i) => {
    const t = i / rate
    const y = shot === 0 ? 0.05 : shot === 2 ? 0.065 :
      0.07 * ease(t, 1.53, 4.29) - 0.02 * ease(t, 17.9, 21.18)
    return [0.28, y]
  }))
  tracks.push({ target: 'gaze.weight', keys: [{ timeMs: 0, value: [0] }] })
  if (shot === 0) track('contact.chinRight', reach.map(progress => [follow * progress]))
  const header = {
    version: 1, id, description, kind: 'sustained', weight: 1, cooldownMs: 0,
    when: { attention: ['game'] }, durationMs: 25000, entry
  }
  const json = JSON.stringify(header, null, 2).slice(0, -2) + ',\n  "tracks": [\n    ' +
    tracks.map(item => JSON.stringify(item)).join(',\n    ') + '\n  ]\n}\n'
  writeFileSync(join(destination, id + '.json'), json)
  console.log(id, tracks.length, tracks.reduce((total, t) => total + t.keys.length, 0))
}
