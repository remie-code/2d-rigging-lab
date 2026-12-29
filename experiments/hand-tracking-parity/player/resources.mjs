import assert from 'node:assert/strict'
import { join } from 'node:path'
import { checkStage3dResources } from '../../../apps/runtime-player/scripts/check-stage3d-resources.mjs'
import { checkSpout2Resources } from '../../../apps/runtime-player/scripts/check-spout2-resources.mjs'

const run = process.argv[2]
assert.match(run, /^[a-f0-9]{32}$/)
const apps = join('C:/workspace/remie/private/hand-tracking/product/D', run, 'apps')
await checkStage3dResources(join(apps, 'player-3d/local/build'))
await checkSpout2Resources(join(apps, 'runtime-player/native/spout2/out/production'))
