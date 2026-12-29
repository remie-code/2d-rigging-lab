import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const { _electron } = createRequire(new URL('../../../apps/editor/package.json', import.meta.url))('@playwright/test')
const run = process.argv[2]
assert.match(run, /^[a-f0-9]{32}$/)
const job = join('C:/workspace/remie/private/hand-tracking/product/D', run)
const player = join(job, 'apps/runtime-player')
const profile = join(job, 'smoke-' + randomUUID())
const slot = join(profile, 'slots/hand-gate')
const json = path => JSON.parse(readFileSync(path, 'utf8'))
assert.equal(realpathSync.native(job), job)
mkdirSync(join(slot, 'stage-selection'), { recursive: true })
mkdirSync(join(slot, 'outputs'))
for (const name of ['input-preferences.json', 'hand-tracking.json', 'stage-selection/runtime-player.json',
  'outputs/browser.json', 'outputs/spout2.json']) {
  copyFileSync(join(job, 'data/slots/hand-gate', name), join(slot, name))
}
copyFileSync(join(job, 'data/character-registry.json'), join(profile, 'character-registry.json'))
const costumes = json(join(profile, 'character-registry.json')).models.map(model => model.modelId)
const paired = costumes.includes('furisode')
assert.deepEqual(costumes, paired ? ['normal', 'furisode'] : ['normal'])

async function until(check, label) {
  const end = Date.now() + 45000
  do {
    const value = await check()
    if (value) return value
    await delay(150)
  } while (Date.now() < end)
  throw Error('Timeout: ' + label)
}

async function verify(restart) {
  assert.equal(json(join(slot, 'input-preferences.json')).autoReceive, false)
  const app = await _electron.launch({
    executablePath: join(job, 'electron/electron.exe'), cwd: job, timeout: 30000,
    args: [player, '--user-data-dir=' + profile, '--profile=hand-gate', '--role=trackingHost',
      '--disable-background-networking', '--remote-debugging-address=127.0.0.1']
  })
  try {
    const page = name => until(() => app.windows().find(p => p.url().endsWith('/' + name + '/index.html')), name)
    const control = await page('control')
    const [where, packaged] = await app.evaluate(({ app }) => [app.getPath('userData'), app.isPackaged])
    assert.equal(where, slot)
    assert.equal(packaged, false)
    const displayed = model => until(async () => {
      const status = await control.evaluate(async () => (await window.runtimePlayer.characters.read()).status)
      if (status.errorMessage) throw Error('3D load failed')
      return status.displayedModelId === model && status.savedModelId === model &&
        status.displayedKind === '3d' && status.previewVisible && !status.loading
    }, '3D preview')
    await displayed(restart && paired ? 'furisode' : 'normal')
    const [face, hand, prefs, outputs] = await control.evaluate(async () => {
      const p = window.runtimePlayer
      return Promise.all([p.input.getStatus(), p.handTracking.getStatus(),
        p.inputPreferences.getStatus(), p.outputs.getStatus()])
    })
    assert.equal(face.connectionState, 'idle')
    assert.equal(prefs.preferences.autoReceive, false)
    assert.equal(prefs.saveState, 'saved')
    assert.equal(hand.connected, false)
    assert.equal(hand.saveState, 'saved')
    assert.equal(hand.preferences.enabled, restart)
    assert.equal(hand.preferences.cameraId, restart ? 'synthetic-unconnected' : null)
    assert.equal(hand.state, restart ? 'idle' : 'off')
    for (const key of ['spout2', 'browser']) assert.equal(outputs[key].state, 'stopped')
    if (!restart) {
      await control.evaluate(() => window.runtimePlayer.windows.openSettings())
      const settings = await page('settings')
      const saved = await settings.evaluate(() => window.runtimePlayer.handTracking.update({
        enabled: true, cameraId: 'synthetic-unconnected'
      }))
      assert.equal(saved.state, 'idle')
      assert.equal(saved.connected, false)
      assert.equal(saved.saveState, 'saved')
    }
    if (paired) {
      const model = restart ? 'normal' : 'furisode'
      const result = await control.evaluate(id => window.runtimePlayer.characters.select(id), model)
      assert.equal(result.result, 'loaded')
      await displayed(model)
      const [state, input, output] = await control.evaluate(() => {
        const p = window.runtimePlayer
        return Promise.all([p.handTracking.getStatus(), p.input.getStatus(), p.outputs.getStatus()])
      })
      assert.equal(input.connectionState, 'idle')
      for (const key of ['spout2', 'browser']) assert.equal(output[key].state, 'stopped')
      assert.equal(state.state, 'idle')
      assert.equal(state.connected, false)
      assert.equal(state.preferences.cameraId, 'synthetic-unconnected')
      assert.equal(state.preferences.enabled, true)
      console.log('Costume switched:', model)
    }
    console.log(restart ? '3D restart and isolated preference restore passed' : '3D startup and disconnected save passed')
  } finally {
    await app.close()
    await until(() => !existsSync(join(slot, 'slot.lock')), 'clean shutdown')
  }
}

await verify(false)
await verify(true)
