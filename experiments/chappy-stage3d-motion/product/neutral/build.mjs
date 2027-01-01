import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gestures } from './gestures.mjs'
import { poses } from './poses.mjs'

export const assets = fileURLToPath(new URL('../../../../apps/runtime-player/assets/', import.meta.url))
const read = path => JSON.parse(readFileSync(join(assets, path), 'utf8'))
const heightMm = 1000 * read('stage3d-motions/profiles/28d2b144af622287b3c74e08d876c0709a2656f624e369a782d7bc1e4cb81c41.json').heightM
// Five.cs, Gesture(t=0,k=1): the same relaxed hand as StillPose. The stored
// axes already include the conversion to each joint's local parent space.
const fingers = read('stage3d-motions/speech/game-curiosity-v1.json').tracks.filter(t => t.target.startsWith('finger.'))
assert.equal(fingers.length, 24)
const round = x => +x.toFixed(7)
const unit = a => {
  const n = Math.hypot(...a)
  return a.map(x => x / n)
}
const mix = (a,b,t) => a.map((x,i) => x + (b[i] - x) * t)
function slerp(a,b,t) {
  const dot = a.reduce((n,x,i) => n + x*b[i],0)
  assert(dot > 0) // All authored rotations are on the same hemisphere.
  const theta = Math.acos(Math.min(1,dot))
  if (theta < .00001) return unit(mix(a,b,t))
  const k = u => Math.sin(theta*u) / Math.sin(theta)
  return a.map((x,i) => k(1-t)*x + k(t)*b[i])
}

// Unity Quaternion.Euler, Z then X then Y.
function euler(x,y,z) {
  const a = [x,y,z].map(v => Math.PI*v/360)
  const [i,j,k] = a.map(Math.sin), [u,v,w] = a.map(Math.cos)
  return [i*v*w+u*j*k, u*j*w-i*v*k, u*v*k-i*j*w, u*v*w+i*j*k]
}

function sample(keys, t) {
  const i = keys.findIndex(([ms]) => ms > t)
  if (i < 0) return keys.at(-1).slice(1)
  const [a,...left] = keys[i-1], [b,...right] = keys[i]
  const u = (t-a)/(b-a)
  return mix(left,right,u*u*(3-2*u))
}

// Keep turning points that would be lost with linear/spherical playback.
function compress(times, values) {
  const size = values[0].length
  const tolerance = size === 4 ? .02*Math.PI/360 : size === 3 ? .04/heightMm : .002
  const interpolate = size === 4 ? slerp : mix
  const key = i => ({ timeMs: times[i], value: values[i].map(round) })
  const keys = []
  function visit(start,end) {
    let worst = tolerance, mid
    for (let i = start+1; i < end; ++i) {
      const u = (times[i]-times[start])/(times[end]-times[start])
      const expected = interpolate(values[start],values[end],u)
      const error = Math.hypot(...values[i].map((x,j) => x-expected[j]))
      if (error > worst) { worst = error; mid = i }
    }
    if (mid === undefined) keys.push(key(start))
    else { visit(start,mid); visit(mid,end) }
  }
  visit(0,times.length-1)
  keys.push(key(times.length-1))
  return keys
}

export function build(id) {
  const { mode: kind, description, weight, cooldownMs, when, multipliers, clip } = read('neutral-motions/'+id+'.json')
  const { durationMs, tracks: timing } = clip
  const overlay = kind === 'temporary'
  const score = (overlay ? gestures : poses)[id]
  const times = new Set([0,durationMs])
  for (let t=20; t<durationMs; t+=20) times.add(t)
  function curve(rows, rest) {
    const zero = rest.map(() => 0)
    const keys = [[0,...(overlay ? zero : rest)], ...rows]
    if (overlay && keys.at(-1)[0] < durationMs) keys.push([durationMs,...zero])
    for (const [i,row] of keys.entries()) {
      assert(row.length === rest.length+1 && row[0] <= durationMs && (!i || row[0] > keys[i-1][0]),id)
      times.add(row[0])
    }
    return t => sample(keys,t)
  }
  const head = curve(score.head,[5,-6,-2])
  const chest = curve(score.chest,[3,-3,-1])
  const hips = curve(score.hips ?? [],[-9,5,-5,0,-1,0])
  const arms = curve(score.arms ?? [],[0,0,0,0,0,0,0])
  const gazeX = timing.param_eyeball_x, gazeY = timing.param_eyeball_y
  const blink = timing.param_eye_left_open
  assert.deepEqual(blink,timing.param_eye_right_open)
  for (const axis of [gazeX,gazeY,blink]) for (const [t] of axis ?? []) times.add(t)
  const lock = curve(score.lock ?? [],[0])
  const timeline = [...times].sort((a,b) => a-b)
  const tracks = []
  function add(target, at) {
    const values = timeline.map(at)
    if (overlay && values.every(a => a.every((x,i) => x === (i === 3 ? 1 : 0)))) return
    tracks.push({ target, keys: compress(timeline,values) })
  }
  add('position.Hips', t => {
    const [x,drop,z] = hips(t)
    return [x,-drop,z].map(v => v/heightMm)
  })
  add('rotation.Hips', t => euler(...hips(t).slice(3)))
  add('rotation.Spine', t => {
    const [x,y,z] = chest(t)
    return euler(.54*x+.32*hips(t)[3],.56*y,.48*z)
  })
  add('rotation.Chest', t => euler(...chest(t)))
  add('rotation.Neck', t => slerp(euler(...chest(t)),euler(...head(t)),.43))
  add('rotation.Head', t => euler(...head(t)))
  const rest = overlay ? 0 : 1
  for (const side of ['L','R']) {
    const s = side === 'L' ? -1 : 1
    add('rotation.Shoulder.'+side, t => {
      const [x,y,z] = chest(t), [lift,asym] = arms(t)
      return euler(x,y,z+s*lift+asym)
    })
    for (const part of ['UpperArm','LowerArm','Hand']) {
      add('rotation.'+part+'.'+side, t => {
        const [,,upper,fore,spread,drift] = arms(t)
        const turn = .8*chest(t)[1]
        if (part === 'UpperArm') return euler(upper+s*drift,turn,s*(-5.3*rest+spread)+drift)
        if (part === 'LowerArm') return euler(-5*rest+fore+s*drift,turn-s*spread*1.85,s*(-8*rest+spread*.8)+1.65*drift)
        return euler(-6*rest+fore*1.1+s*drift,turn-s*spread*2.5,s*(-12*rest+spread*.88)+2*drift)
      })
    }
  }
  for (const finger of fingers) {
    const axis = unit(finger.keys[0].value.slice(0,3))
    const base = rest*Math.acos(finger.keys[0].value[3])
    const scale = finger.target.includes('3.') ? .55 : 1
    add(finger.target,t => {
      const angle = base + scale*arms(t)[6]*Math.PI/360
      return [...axis.map(x => x*Math.sin(angle)),Math.cos(angle)]
    })
  }
  if (blink) add('face.Blink',t => [1-sample(blink,t)[0]])
  if (gazeX) {
    // Partner is at positive yaw in Turn.cs. The 2D rig looks left to see them.
    add('gaze.xy', t => [-1.15*sample(gazeX,t)[0],sample(gazeY,t)[0]-(score.down ?? 0)])
    add('gaze.weight',lock)
  }
  // In another partner-facing pose, let the outgoing turn last until the
  // incoming one is established. Otherwise the head swings back to centre.
  const entry = { cueMs: 0, hipsMs: 1920, trunkMs: 1510, neckMs: 1120, headMs: 980,
    faceMs: 170, fingersMs: 840, holdMs: 90, releaseMs: 1100, ...score.entry }
  return { version: 1, id, kind, description, weight, cooldownMs, when, multipliers, durationMs, entry, tracks }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = process.argv[2] ?? join(assets,'stage3d-motions/neutral')
  mkdirSync(out,{recursive:true})
  for (const id of Object.keys({...poses,...gestures})) {
    const { tracks, ...meta } = build(id)
    const json = JSON.stringify(meta,null,2).slice(0,-2)+',\n  "tracks": [\n    '+
      tracks.map(track => JSON.stringify(track)).join(',\n    ')+'\n  ]\n}\n'
    writeFileSync(join(out,id+'.json'),json)
    console.log(id,tracks.length,tracks.reduce((n,t) => n+t.keys.length,0))
  }
}
