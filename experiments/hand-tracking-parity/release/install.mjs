import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { constants, copyFileSync, cpSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

// The caller creates and verifies an empty, ACL-protected destination first.
const [job, source, model, root, mode] = process.argv.slice(2)
if (mode === '--integration') {
  assert.equal(dirname(job), join('C:/workspace/remie/private/hand-tracking/product/D'))
  assert.equal(root, join(job, 'test-client'))
} else {
  assert.equal(mode, undefined)
  assert.equal(dirname(root), join(process.env.LOCALAPPDATA, 'Remie/RuntimePlayer-Hand'))
}
assert.equal(realpathSync.native(root), root)
assert.deepEqual(readdirSync(root), [])
const json = file => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex')
const write = (file, value) => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(value), { flag: 'wx' })
}
const copy = (file, target) => {
  mkdirSync(dirname(target), { recursive: true })
  copyFileSync(file, target, constants.COPYFILE_EXCL)
  assert.equal(digest(target), digest(file))
}
const previous = join(process.env.APPDATA, '@private-2d-rigging-lab/runtime-player/character-registry.json')
const before = digest(previous)
const registry = json(previous)
assert.deepEqual([registry.version, registry.revision, registry.models.length], [3, 12, 5])
const baseline = structuredClone(registry)
const data = join(root, 'data')
const slot = join(data, 'slots/hand-release')
const entries = registry.models
for (const item of entries) assert.equal(realpathSync.native(item.directoryPath), item.directoryPath)
function installCostume(folder, packageId) {
  const matches = entries.filter(item => item.kind === '3d' && item.packageId === packageId)
  assert.equal(matches.length, 1)
  const [item] = matches
  const newer = join(source, folder)
  const oldMeta = json(join(item.directoryPath, 'model.stage3d.json'))
  const { fingers, sleeves, ...meta } = json(join(newer, 'model.stage3d.json'))
  assert.equal(fingers?.length, 30)
  if (folder === 'remie-furisode') {
    assert.deepEqual(sleeves.map(x => x.role).sort(), ['Sleeve.L','Sleeve.R','SleeveEnd.L','SleeveEnd.R'])
  } else assert.equal(sleeves, undefined)
  assert(isDeepStrictEqual(meta, oldMeta), 'Unexpected change to existing model metadata')
  assert.equal(meta.modelId, packageId)
  for (const dir of [item.directoryPath, newer]) assert.equal(digest(join(dir, 'avatar.bundle')), meta.sha256)
  item.directoryPath = join(root, 'models', folder)
  for (const file of ['model.stage3d.json','avatar.bundle']) copy(join(newer, file), join(item.directoryPath, file))
  return item
}
const normal = installCostume('remie', 'remie-v1.7-garmentknot')
const furisode = installCostume('remie-furisode', 'remie-v1.8-furisode')
assert.equal(normal.characterId, furisode.characterId)
assert.equal(registry.models.filter((item, i) => !isDeepStrictEqual(item, baseline.models[i])).length, 2)
assert.equal(digest(model), '68db326c5c6f3273456f803eae0faf5440478369f2c3ee67258d2f36512e8d76')
copy(model, join(data, 'hand-tracking/end2end.onnx'))
write(join(data, 'character-registry.json'), registry)
write(join(slot, 'stage-selection/runtime-player.json'), {
  schemaVersion: 'runtime-player-stage-selection-v2', selectedModelId: normal.modelId, migration: { state: 'complete' },
  recent: [{characterId: normal.characterId, kind: '3d', modelId: normal.modelId}],
  framing: {[normal.modelId]: {coordinateSpace: 'stage-frame-center-v2', zoomScale: 1, pan: {x: 0, y: 0}}}
})
write(join(slot, 'input-preferences.json'), {version: 1, autoReceive: false, motionMirror: true, receivePort: 49983, iphoneHost: ''})
write(join(slot, 'hand-tracking.json'), {version: 1, enabled: false, cameraId: null})
for (const key of ['spout2', 'browser']) write(join(slot, 'outputs', key + '.json'), {version: 1, enabled: false})
const pack = join(job, 'win-unpacked')
const target = join(root, 'win-unpacked')
cpSync(pack, target, {recursive: true, force: false, errorOnExist: true})
for (const item of readdirSync(pack, {recursive: true, withFileTypes: true})) {
  if (item.isFile()) {
    const path = join(item.parentPath, item.name)
    assert.equal(digest(path), digest(join(target, path.slice(pack.length + 1))))
  }
}
assert.equal(digest(previous), before)
console.log('Five registrations preserved. Two costumes verified against current originals. Installed files match the pack.')
