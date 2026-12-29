// Merged Stage, production Spout registry. The only camera is a synthetic pipe child.
import assert from 'node:assert/strict'
import cp from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { registerHooks, syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { checkStage3dResources } from '../../../apps/runtime-player/scripts/check-stage3d-resources.mjs'
import { checkSpout2Resources } from '../../../apps/runtime-player/scripts/check-spout2-resources.mjs'

const [run, pack, models, digest] = process.argv.slice(2)
for (const value of [run, pack, models]) assert.match(value, /^[a-f0-9]{32}$/)
const base = join('C:/workspace/remie/private/hand-tracking/product')
const job = join(base, 'D', run)
const resources = join(base, 'D', pack, 'win-unpacked/resources')
const stage = join(resources, 'stage3d')
const executable = join(stage, 'Stage3D.exe')
const helper = join(resources, 'spout2/spout2-sender.exe')
const camera = join(job, 'rtmw-camera.exe')
const manifest = join(base, 'B', models, 'models/remie/model.stage3d.json')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
for (const path of [job, executable, helper, camera, manifest]) assert.equal(realpathSync.native(path), path)
assert.equal(process.env.TEMP, join(job, 'temp'))
assert.equal(sha(readFileSync(camera)), digest.toLowerCase())
await checkStage3dResources(stage)
await checkSpout2Resources(join(resources, 'spout2'))
const binaries = {}
for (const file of ['Managed/Assembly-CSharp.dll', 'Plugins/x86_64/StageSpout.dll']) {
  const path = join(stage, 'Stage3D_Data', file)
  assert.equal(realpathSync.native(path), path)
  const bytes = readFileSync(path)
  assert(bytes.includes('StageTakeWaitEvent'))
  for (const symbol of ['StageGpuWaitTicks', 'StageRenderThreads', 'StageSampleSequences',
    'STAGE_TEST_GPU_WAIT', 'STAGE_TEST_FRAME_TIMES', 'RiggingLabPhase2SenderList', 'RiggingLabPhase2Active']) {
    assert(!bytes.includes(symbol) && !bytes.includes(Buffer.from(symbol, 'utf16le')), symbol)
  }
  binaries[file] = sha(bytes)
}
const children = []
const spawn = cp.spawn
cp.spawn = (exe, args, options) => {
  assert(exe === camera || exe === executable)
  const child = spawn(exe, args, { ...options, windowsHide: true })
  children.push(child)
  return child
}
syncBuiltinESMExports()
const player = new URL('../../../apps/runtime-player/src/', import.meta.url)
const hook = registerHooks({
  resolve(id, context, next) {
    return next(context.parentURL?.startsWith(player.href) && id.startsWith('.') ? id + '.ts' : id, context)
  }
})
const source = id => import(new URL('main/' + id + '.ts', player))
const { startThreeDRuntime } = await source('stage/three-d/three-d-runtime')
const { readStage3dManifest } = await source('models/three-d/stage3d-manifest')
const { inspectSpout2Sender } = await source('outputs/spout2/spout2-inspect')
const { createHandNative } = await source('controllers/tracking/hand-native')
const { HandRun } = await source('controllers/tracking/hand-run')
hook.deregister()
process.env.RUNTIME_PLAYER_HAND_DIR = job
process.env.RUNTIME_PLAYER_HAND_MODEL = join(job, 'dummy.onnx')
const native = createHandNative({ packaged: false, resourcesPath: job })
const cameraId = 'synthetic-camera'
assert.deepEqual(await native.list(), [{ id: cameraId, name: 'Test camera' }])
const model = await readStage3dManifest(manifest)
const name = 'RiggingLab-Stage-test-' + randomUUID()
const absent = { state: 'absent', name }
const present = { state: 'present', name, width: 1080, height: 1920, dxgiFormat: 28 }
const events = []
async function inspect(label, expected) {
  assert.deepEqual(await inspectSpout2Sender(helper, name), expected)
  events.push([label, expected.state])
}
const enable = async () => {
  await inspect('before start', absent)
  await runtime.setOutput(true)
  await inspect('started', present)
}
const log = join(job, 'stage3d.log')
await inspect('before launch', absent)
const runtime = await startThreeDRuntime({
  executable, args: ['-force-d3d11', '-logFile', log],
  configure: {
    manifestPath: model.manifestPath, modelId: model.packageId, sha256: model.sha256,
    frame: { logicalWidth: 1080, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1920 },
    view: { coordinateSpace: 'stage-frame-center-v2', zoomScale: 1, pan: { x: 0, y: 0 } },
    revision: 0, senderName: name, previewVisible: false
  }
})
const phases = []
const hands = new HandRun(native, state => {
  if (phases.at(-1) !== state) phases.push(state)
}, () => assert.fail('Unexpected preview'))
const generations = new Map()
let stopMs
try {
  const channel = runtime.hand
  assert(channel)
  const ack = channel.acknowledge.bind(channel)
  channel.acknowledge = (reply, observation) => {
    ack(reply, observation)
    const ids = generations.get(observation.generation) ?? new Set()
    ids.add(observation.seq)
    generations.set(observation.generation, ids)
  }
  async function advance(n) {
    const start = Date.now()
    const baseline = [...generations.values()][n - 1]?.size ?? 0
    do {
      assert(Date.now() - start < 5000, 'No hand ACK progression')
      await wait(40)
    } while (([...generations.values()][n - 1]?.size ?? 0) < baseline + 12)
    assert.equal(generations.size, n)
    assert.equal(phases.at(-1), 'running')
    await runtime.ping()
  }
  const target = { cameraId, channel, mirror: false }
  hands.select(target)
  await advance(1)
  await enable()
  await advance(1)
  await inspect('hand active', present)
  await hands.stop()
  await runtime.ping()
  await inspect('hand stopped', present)
  hands.select(target)
  await advance(2)
  await inspect('hand restarted', present)
  await runtime.setOutput(false)
  await inspect('output stopped', absent)
  await advance(2)
  await enable()
  await advance(2)
  await inspect('output restarted', present)
  assert.deepEqual(phases, ['starting', 'running', 'starting', 'running'])
} finally {
  try { await hands.stop() }
  finally {
    const start = performance.now()
    await runtime.stop()
    stopMs = performance.now() - start
    assert(runtime.exitConfirmed)
    await inspect('shutdown', absent)
  }
}
assert.equal(children.length, 4) // list, Stage, two mock sessions
assert(children.every(child => child.exitCode === 0))
const waitEvents = readFileSync(log, 'utf8').split(/\r?\n/).filter(line => line.includes('gpuWait='))
assert(!waitEvents.some(line => /failed|release-unconfirmed/.test(line)))
const ackCounts = [...generations.values()].map(ids => ids.size)
writeFileSync(join(job, 'gpu-result.json'), JSON.stringify({
  pack, models, binaries, name, events, phases, ackCounts, stopMs, waitEvents,
  exited: children.map(child => child.pid)
}, null, 2), { flag: 'wx' })
console.log({ ackCounts, stopMs, waitEvents: waitEvents.length, inspections: events.length })
