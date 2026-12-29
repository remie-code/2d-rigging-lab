import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { comparisonPoints, verifyArtifact } from './contract.mjs'

function read(path) {
  const data = readFileSync(new URL('../../' + path, import.meta.url), 'utf8')
  try {
    return JSON.parse(data)
  } catch {
    throw new Error(`Invalid JSON in ${path}`)
  }
}

const args = process.argv.slice(2)
assert.ok(!args.length || (args.length === 1 && args[0] === '--manifest-only'),
  'Usage: node recall/contract/verify.mjs [--manifest-only]')
const sides = args.length ? [] : ['past', 'present']
const clips = read('stimuli/clips.json')
const ids = new Set()
for (const clip of clips) {
  const points = comparisonPoints(clip, read(`tmp/stimuli/${clip.clipId}/manifest.json`))
  for (const side of sides) {
    verifyArtifact(side, read(`tmp/recall/${side}/${clip.clipId}.json`), clip, points)
  }
  for (const point of points) ids.add(point.pointId)
  console.log(clip.clipId, points.length)
}
assert.ok(clips.length === 3 && ids.size === 69, 'Expected three clips and 69 distinct points')
console.log(['manifest', ...sides].join(' + '), ids.size, 'points OK')
