import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const [before, after] = process.argv.slice(2)
assert(before && after, 'Specify baseline and candidate replay directories')
const read = (dir, name, file) => readFileSync(join(dir, name, file))
const log = (dir, name) => read(dir, name, 'sleeve.csv').toString('utf8').trim().split(/\r?\n/).slice(1)
const png = frame => 'right/' + String(frame).padStart(8, '0') + '.png'
let checks = 0, inverted = 0, stillInverted = 0
for (const name of ['talk', 'raise', 'wave', 'gestures', 'both', 'touch', 'return', 'free']) {
  assert(read(before, name, 'right.jsonl').equals(read(after, name, 'right.jsonl')), name)
  const left = log(before, name)
  const right = log(after, name)
  assert.equal(left.length, 1204)
  assert.equal(right.length, left.length)
  let raised = 0, flipped = 0, residual = 0
  for (let i = 0; i < left.length; i++) {
    const [frame, side, drop, , wrist, elbow] = left[i].split(',')
    const [newFrame, newSide, newDrop, angle, newWrist, newElbow] = right[i].split(',')
    assert.equal(frame, String(i >> 1))
    assert.equal(side, i % 2 === 0 ? 'L' : 'R')
    assert.equal(newFrame, frame)
    assert.equal(newSide, side)
    assert(Math.abs(Number(wrist) - Number(newWrist)) < 1e-5 && Math.abs(Number(elbow) - Number(newElbow)) < 1e-5)
    assert(Number.isFinite(Number(newDrop)) && Number.isFinite(Number(angle)))
    if (Number(wrist) > Number(elbow)) {
      raised++
      if (Number(drop) < 0) flipped++
      if (Number(newDrop) < 0) residual++
    }
    checks++
  }
  for (const dir of [before, after]) {
    assert.equal(readdirSync(join(dir, name, 'right')).length, 62)
    for (let i = 0; i <= 610; i += 10) {
      const image = read(dir, name, png(Math.min(i, 601)))
      assert(image.length > 10000 && image.readUInt32BE(16) === 960 && image.readUInt32BE(20) === 540)
    }
  }
  for (const frame of name === 'raise' ? [0, 601] : [0]) {
    assert(read(before, name, png(frame)).equals(read(after, name, png(frame))), name + ' neutral pose')
  }
  console.log(name, { raised, flipped, residual })
  inverted += flipped
  stillInverted += residual
}
assert(inverted > 0 && stillInverted === 0, 'Sleeve tip rose above its root with a raised wrist')
console.log('PASS:', checks, 'sleeve samples, unchanged elbow and wrist heights, warm-up and release frames')
