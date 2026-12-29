import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkHandResources } from '../../../apps/runtime-player/scripts/check-hand-resources.mjs'
import { checkStage3dResources } from '../../../apps/runtime-player/scripts/check-stage3d-resources.mjs'
import { checkSpout2Resources } from '../../../apps/runtime-player/scripts/check-spout2-resources.mjs'

const [root, cameraSha] = process.argv.slice(2)
const player = createRequire(new URL('../../../apps/runtime-player/package.json', import.meta.url))
const builder = createRequire(player.resolve('electron-builder'))
const { listPackage } = createRequire(builder.resolve('app-builder-lib'))('@electron/asar')
const resources = join(root, 'resources')
const archive = join(resources, 'app.asar')
const hand = join(resources, 'hand-tracking')
await checkHandResources(hand)
await checkStage3dResources(join(resources, 'stage3d'))
await checkSpout2Resources(join(resources, 'spout2'))
assert.equal(createHash('sha256').update(readFileSync(join(hand, 'rtmw-camera.exe'))).digest('hex'), cameraSha.toLowerCase())
for (const name of ['Runtime Player.exe', 'LICENSE.electron.txt', 'LICENSES.chromium.html']) {
  assert(lstatSync(join(root, name)).size > 0, name)
}
const loose = readdirSync(root, { recursive: true })
for (const file of loose) assert(!lstatSync(join(root, file)).isSymbolicLink())
const packed = listPackage(archive)
for (const file of [...loose, ...packed]) {
  assert(!/\.(?:onnx|bundle|stage3d\.json|rgb|jsonl|mp4|avi|mov|mkv|py|pyc)$|(?:^|[\\/])(?:character-registry|hand-tracking|input-preferences)\.json$/i.test(file), 'Unexpected data in application: ' + file)
}
assert(packed.some(file => file.replaceAll('\\','/') === '/out/main/main.js'))
console.log('Packaged runtime, camera, notices, Stage3D, sender and file inventory verified.')
