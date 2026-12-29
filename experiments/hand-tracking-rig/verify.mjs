import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const hashes = {
  normal: '06e4373006af55d616f5fad2583c287c715a849290508161ccb7da830d28ece9',
  furisode: '19a2b2ff893a9809820a04d23bafbf2c694444863ded37aaac038930be6971a6',
}
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z
const normal = new Map()
for (const [label, hash] of Object.entries(hashes)) {
  const report = JSON.parse(readFileSync(join(process.argv[2], label + '.json'), 'utf8'))
  assert.equal(report.sha256, hash)
  assert.equal(report.unityVersion, '2022.3.22f1')
  assert.deepEqual(report.components, ['UnityEngine.Animator', 'UnityEngine.SkinnedMeshRenderer', 'UnityEngine.Transform'])
  assert.equal(report.liveControllers, 0)
  assert.deepEqual(report.boundSleeves, [])
  const furi = label === 'furisode'
  const expected = new Map()
  for (const side of ['L', 'R']) {
    let parent = 'Chest'
    for (const role of ['Shoulder', 'UpperArm', 'LowerArm', 'Hand']) {
      const name = role + '.' + side
      expected.set(name, parent)
      parent = name
    }
    for (const finger of ['Thumb', 'Index', 'Middle', 'Ring', 'Little']) {
      parent = 'Hand.' + side
      for (const n of [1, 2, 3]) {
        const name = finger + n + '.' + side
        expected.set(name, parent)
        parent = name
      }
    }
    if (furi) {
      parent = 'LowerArm.' + side
      for (const n of [1, 2, 3, 4, 5, 6, 'End']) {
        const name = 'Sode' + side + '_' + n
        expected.set(name, parent)
        parent = name
      }
    }
  }
  let samples = 0
  for (const joint of report.joints) {
    const { name, parent, skins, curlLocal, palmNormalLocal } = joint
    assert.equal(expected.get(name), parent, name)
    assert(expected.delete(name))
    const sleeve = name.startsWith('Sode')
    const renderers = []
    if (!sleeve) {
      if (!furi || name !== 'UpperArm.R') renderers.push('R30_Portrait')
      if (/^(Shoulder|UpperArm|LowerArm)\./.test(name)) renderers.push(furi ? 'Cloth' : 'R30_Garment')
      assert(Math.abs(dot(curlLocal, palmNormalLocal)) < 1e-4, name)
      for (const key of ['curlLocal', 'palmNormalLocal']) {
        const axis = joint[key]
        assert(Math.abs(dot(axis, axis) - 1) < 1e-4, name)
        if (furi && !/^(Shoulder|UpperArm|LowerArm)\./.test(name)) {
          assert(dot(normal.get(name)[key], axis) > .9999, name)
        }
      }
      if (!furi) normal.set(name, joint)
    } else if (!name.endsWith('_End')) renderers.push('Cloth')
    assert.deepEqual(skins.map(s => s.renderer).sort(), renderers.sort(), name)
    for (const skin of skins) {
      assert(skin.vertices > 0 && skin.weightSum > 0 && skin.maxWeight > 0 && skin.maxWeight <= 1.00001, name)
      const axes = sleeve ? ['x', 'y', 'z'] : ['x', 'y', 'z', 'curl']
      assert.equal(skin.samples.length, axes.length * 5, name)
      for (const axis of axes) {
        for (const degrees of [-45, -15, 15, 45, 0]) {
          const s = skin.samples.find(row => row.axis === axis && row.degrees === degrees)
          const id = [name, skin.renderer, axis, degrees].join(' ')
          assert(s && Number.isFinite(s.maxMm) && s.maxMm >= 0, id)
          if (!degrees) assert(s.moved === 0 && s.maxMm <= .01, id)
          else assert(s.moved > 0 && s.moved <= skin.vertices && s.maxMm > .1, id)
          samples++
        }
      }
    }
  }
  assert.equal(expected.size, 0)
  console.log(label, 'PASS', report.joints.length, 'joints,', samples, 'rotation/reset checks')
}
