import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { liveInput } from '../../../hand-tracking/experiments/player-hand-tracking/avatar/live.mjs'
import { rigFromProbe } from '../../../hand-tracking/experiments/player-hand-tracking/avatar/arm-ik.mjs'

const { joints, rows } = JSON.parse(readFileSync(join(process.argv[2], 'targets.json'), 'utf8'))
const drive = liveInput(rigFromProbe({ joints }))
assert.equal(rows.length, 36)
for (const { input, raised, hand, sign, wrist, elbow } of rows) {
  const side = s => ({ ...s, hand_present: s.hand.every(Boolean) })
  const { left } = drive({ type: 'frame', seq: input.seq, t_us: input.captureUs,
    source: 'synthetic', width: input.width, height: input.height,
    hybrid: { left: side(input.left), right: side(input.right) } })
  assert.equal(!!left.raised, raised)
  assert.equal(!!left.hand?.length, hand)
  assert.equal(left.palmSign ?? 0, sign)
  if (!left.valid) continue
  for (const [a, b] of [[left.wrist, wrist], [left.elbow, elbow]]) {
    assert(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < .0002, 'IK error above 0.2 mm')
  }
}
console.log('PASS: 36 synthetic frames vs liveInput')
