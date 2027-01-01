import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { assets, build } from './build.mjs'

// Resolve the player's extensionless TypeScript imports only for this test.
const source = new URL('../../../../apps/runtime-player/src/main/controllers/autonomous/control-channel/', import.meta.url)
const hook = registerHooks({
  resolve(specifier, context, next) {
    const local = context.parentURL?.startsWith(source.href) && /^\.\/[\w-]+$/.test(specifier)
    return next(local ? specifier+'.ts' : specifier,context)
  }
})
const { neutralAttentionValues, neutralFocusValues, neutralParticipationValues } = await import(new URL('neutral-context.ts',source))
const { loadNeutralMotionSnapshot, neutralMotionWeight } = await import(new URL('neutral-motion-assets.ts',source))
const { loadStage3dMotionAssets } = await import(new URL('stage3d-motion-assets.ts',source))
const { Stage3dNeutral } = await import(new URL('stage3d-neutral.ts',source))
hook.deregister()

const reports = []
const { motions: old } = await loadNeutralMotionSnapshot(assets, line => reports.push(line))
const library = await loadStage3dMotionAssets(assets,line => reports.push(line))
assert.equal(reports.length,1,reports.join('\n')) // 2D directory announcement
assert.equal(old.length,19)
const cinema = ['cinema-chin','cinema-lean','cinema-rest']
const motions = library.selectNeutral({
  neutralIds: library.approval.neutral.map(x => x.id),
  faceRoles: ['Blink','MouthSmile'], fingers: true, legs: true, chinRight: true, gaze: true
})
assert.deepEqual(motions.map(m => m.id).sort(),[...old.map(m => m.id),...cinema].sort())
const get = id => motions.find(m => m.id === id)
for (const id of cinema) {
  assert.deepEqual(get(id).when.attention,['game'])
  assert.equal(get(id).kind,'sustained')
}

let total = 0
for (const original of old) {
  const { id, mode, clip } = original, motion = get(id)
  assert.deepEqual(motion,JSON.parse(JSON.stringify(build(id))),id+' is out of date')
  for (const field of ['weight','when','multipliers','cooldownMs','description']) {
    assert.deepEqual(motion[field],original[field],id+' '+field)
  }
  assert.equal(motion.kind,mode)
  assert.equal(motion.durationMs,clip.durationMs)
  const keys = name => motion.tracks.find(t => t.target === name)?.keys
  for (const {target,keys: curve} of motion.tracks) {
    total += curve.length
    assert.equal(curve[0].timeMs,0)
    assert.equal(curve.at(-1).timeMs,motion.durationMs)
    if (target.startsWith('face.')) assert.equal(target,'face.Blink')
    if (mode === 'temporary') {
      const zero = curve[0].value.map((_,i) => i === 3 ? 1 : 0)
      assert.deepEqual(curve[0].value,zero)
      assert.deepEqual(curve.at(-1).value,zero)
    }
  }
  if (mode === 'sustained') {
    assert.equal(motion.tracks.filter(t => t.target.startsWith('finger.')).length,24)
    for (const side of ['L','R']) for (const part of ['Shoulder','UpperArm','LowerArm','Hand']) {
      assert(keys('rotation.'+part+'.'+side).length > 2,id+' '+part+side)
    }
    assert(keys('position.Hips').every(k => k.value[1] < 0))
  }
  if (clip.tracks.param_eye_left_open) {
    assert(keys('face.Blink').some(k => k.value[0] > .99))
    assert.equal(keys('face.Blink').at(-1).value[0],0)
  }
  if (clip.tracks.param_eyeball_x) {
    const gaze = keys('gaze.xy'), lock = keys('gaze.weight')
    assert.equal(lock.at(-1).value[0],0)
    assert(lock.some(k => k.value[0] > .3))
    // Check that the eyes lead the first head target in directed turns.
    if (/^(viewers-|partner-|glance-|look-up|screen-read|near-focus|follow-line)/.test(id)) {
      const first = gaze.find(k => Math.hypot(...k.value) > .15)
      const head = keys('rotation.Head')
      const movement = head.find(k => Math.hypot(...k.value.map((v,i) => v-head[0].value[i])) > .01)
      assert(first.timeMs < movement.timeMs,id)
    }
  }
}

// Evaluate the head offset at every incoming key during all six partner turns.
// This follows AutonomousBody.Joint.Apply without screen input or contact.
function product([x,y,z,w],[i,j,k,u]) {
  return [w*i+x*u+y*k-z*j,w*j-x*k+y*u+z*i,w*k+x*j-y*i+z*u,w*u-x*i-y*j-z*k]
}
function yaw([x,y,z,w]) {
  return Math.atan2(2*(w*y+x*z),1-2*(x*x+y*y))*180/Math.PI
}
const partner = motions.filter(m => m.id.startsWith('partner-'))
const head = m => m.tracks.find(t => t.target === 'rotation.Head').keys
assert.equal(partner.length,3)
for (const from of partner) for (const to of partner) {
  if (from === to) continue
  const keys = head(to)
  const origin = head(from).at(-1).value
  const delta = product(origin,keys[0].value.map((x,i) => i === 3 ? x : -x))
  const half = Math.acos(delta[3]/Math.hypot(...delta))
  const axisLength = Math.hypot(...delta.slice(0,3))
  const minYaw = Math.min(yaw(origin),yaw(keys.at(-1).value))-3
  for (const { timeMs,value } of keys) {
    const u = timeMs/to.entry.headMs
    if (u > 1) break
    const angle = half*(1-u*u*(3-2*u))
    const remaining = delta.map((x,i) => i === 3 ? Math.cos(angle) : x*Math.sin(angle)/axisLength)
    assert(yaw(product(remaining,value)) >= minYaw,from.id+' to '+to.id)
  }
}

// Each destination receives the same three-axis context over its own connection.
// Exercise every eligible choice using a draw inside its own weight interval.
let scenes = 0, draws = 0
for (const [index,venue] of ['stream','discord'].entries()) {
  for (const attention of neutralAttentionValues) for (const focus of neutralFocusValues)
    for (const participation of neutralParticipationValues) {
      const context = { attention, focus, participation }
      const owner = index+1
      const channel = { current: { connectionGeneration: owner, generation: ++scenes, context } }
      const weight = m => neutralMotionWeight(m,context)
      for (const kind of ['sustained','temporary']) {
        const choices = motions.filter(m => m.kind === kind && weight(m) > 0)
        const expected = old.filter(m => m.mode === kind && weight(m) > 0)
        assert(expected.length > 0,venue+' '+JSON.stringify(context))
        if (kind === 'sustained') assert(expected.some(m => m.cooldownMs === 0))
        const classic = choices.filter(m => !cinema.includes(m.id))
        const pairs = list => list.map(m => [m.id,weight(m)]).sort()
        assert.deepEqual(pairs(classic),pairs(expected))
        assert.deepEqual(choices.filter(m => cinema.includes(m.id)).map(m => m.id).sort(),
          kind === 'sustained' && attention === 'game' ? cinema : [])
        let cumulative = 0
        const totalWeight = choices.reduce((n,m) => n+weight(m),0)
        for (const choice of choices) {
          const draw = (cumulative+.5*weight(choice))/totalWeight
          cumulative += weight(choice)
          const random = kind === 'sustained' ? [draw] : [0,0,0,0,draw]
          const player = new Stage3dNeutral(motions,channel,() => random.shift() ?? 0)
          const first = player.sample(0)
          assert.equal(first.owner,owner)
          const selected = kind === 'sustained' ? first.poseId : player.sample(14_000).gestureId
          assert.equal(selected,choice.id)
          draws++
        }
      }
    }
}
assert.equal(scenes,72)
const standalone = new Stage3dNeutral(motions,{current:null},() => 0)
assert(neutralMotionWeight(get(standalone.sample(0).poseId),{ attention:'none',focus:'normal',participation:'neither' }) > 0)
console.log({ authored:old.length, keys:total, loaded:motions.length, scenes, draws, standalone:'ok' })
