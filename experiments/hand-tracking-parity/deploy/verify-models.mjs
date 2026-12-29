import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'

const [settings, models, staged] = process.argv.slice(2)
const json = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
const registry = json(join(settings, 'character-registry.json'))
assert.deepEqual([registry.version, registry.revision, registry.models.length], [3, 12, 5])
for (const [name, id] of [['remie', 'remie-v1.7-garmentknot'], ['remie-furisode', 'remie-v1.8-furisode']]) {
  const existing = join(models, name)
  const entries = registry.models.filter(m => m.packageId === id && m.kind === '3d')
  assert.deepEqual(entries.map(m => m.directoryPath), [existing])
  assert.equal(realpathSync.native(existing), existing)
  const current = json(join(existing, 'model.stage3d.json'))
  const { fingers, sleeves, ...same } = json(join(staged, name, 'model.stage3d.json'))
  assert.deepEqual(same, current)
  assert.equal(same.modelId, id)
  assert.equal(same.bundle, 'avatar.bundle')
  assert.equal(fingers.length, 30)
  if (name === 'remie') assert.equal(sleeves, undefined)
  else assert.deepEqual(sleeves.map(bone => bone.role).sort(), ['Sleeve.L', 'Sleeve.R', 'SleeveEnd.L', 'SleeveEnd.R'])
  for (const folder of [existing, join(staged, name)]) {
    assert.equal(createHash('sha256').update(readFileSync(join(folder, same.bundle))).digest('hex'), same.sha256)
  }
}
console.log('Verified both registrations, identical bundles, additions limited to fingers and sleeves.')
