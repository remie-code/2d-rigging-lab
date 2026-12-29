import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const { _electron } = createRequire(new URL('../../../apps/editor/package.json', import.meta.url))('@playwright/test')
const [root, trial, mode, location] = process.argv.slice(2)
const checkPreferences = mode === '--integration'
const dir = location === '--installed'
  ? join('C:/workspace/remie/code/ai-native-live2d-editor/apps/runtime-player/dist/win-unpacked')
  : join(root, 'win-unpacked')
const data = join(trial, 'data')
const slot = join(data, 'slots/hand-release')
const json = file => JSON.parse(readFileSync(file, 'utf8'))
for (const name of ['character-registry.json', 'hand-tracking/end2end.onnx',
  ...['input-preferences.json', 'hand-tracking.json', 'outputs/spout2.json', 'outputs/browser.json',
    'stage-selection/runtime-player.json'].map(f => 'slots/hand-release/' + f)]) {
  mkdirSync(dirname(join(data, name)), {recursive: true})
  copyFileSync(join(root, 'data', name), join(data, name))
}
const costumes = json(join(data, 'character-registry.json')).models
const normal = costumes.find(m => m.packageId === 'remie-v1.7-garmentknot')
const furisode = costumes.find(m => m.packageId === 'remie-v1.8-furisode')
async function until(check, label) {
  const end = Date.now() + 45000
  do {
    const value = await check()
    if (value) return value
    await delay(150)
  } while (Date.now() < end)
  throw Error('Timeout: ' + label)
}

async function verify(from, to) {
  const restored = checkPreferences && from === furisode
  assert.equal(json(join(slot, 'input-preferences.json')).autoReceive, false)
  assert.equal(json(join(slot, 'hand-tracking.json')).enabled, restored)
  for (const output of ['browser','spout2']) assert.equal(json(join(slot, 'outputs', output + '.json')).enabled, false)
  const app = await _electron.launch({
    executablePath: join(dir, 'Runtime Player.exe'), cwd: dir, timeout: 45000,
    args: ['--user-data-dir=' + data, '--role=trackingHost', '--profile=hand-release',
      '--disable-background-networking', '--remote-debugging-address=127.0.0.1']
  })
  try {
    const control = await until(() => app.windows().find(p => p.url().endsWith('/control/index.html')), 'control')
    const [where, packaged, name] = await app.evaluate(({app}) => [app.getPath('userData'), app.isPackaged, app.getName()])
    assert.equal(where, slot)
    assert.equal(packaged, true)
    assert.equal(await app.evaluate(({app}) => app.getPath('exe')), join(dir, 'Runtime Player.exe'))
    console.log('Packaged app:', name)
    async function displayed(model, enabled) {
      await until(async () => {
        const { status, list } = await control.evaluate(() => window.runtimePlayer.characters.read())
        if (status.errorMessage) throw Error('3D load failed')
        assert.equal(list.models.length, 5)
        return status.displayedModelId === model.modelId && status.savedModelId === model.modelId &&
          status.displayedKind === '3d' && status.previewVisible && !status.loading
      }, '3D preview')
      const [face, hand, prefs, outputs] = await control.evaluate(() => {
        const p = window.runtimePlayer
        return Promise.all([p.input.getStatus(), p.handTracking.getStatus(),
          p.inputPreferences.getStatus(), p.outputs.getStatus()])
      })
      assert.equal(face.connectionState, 'idle')
      assert.equal(prefs.preferences.autoReceive, false)
      assert.equal(hand.connected, false)
      assert.equal(hand.state, enabled ? 'idle' : 'off')
      assert.equal(hand.preferences.enabled, enabled)
      assert.equal(hand.preferences.cameraId, enabled ? 'synthetic-unconnected' : null)
      assert.equal(hand.saveState, 'saved')
      for (const key of ['spout2', 'browser']) assert.equal(outputs[key].state, 'stopped')
    }
    await displayed(from, restored)
    if (checkPreferences) {
      await control.evaluate(() => window.runtimePlayer.windows.openSettings())
      const settings = await until(() => app.windows().find(p => p.url().endsWith('/settings/index.html')), 'settings')
      const saved = await settings.evaluate(enabled => window.runtimePlayer.handTracking.update({
        enabled, cameraId: enabled ? 'synthetic-unconnected' : null
      }), !restored)
      assert.equal(saved.saveState, 'saved')
      assert.equal(saved.connected, false)
      await settings.close()
      await displayed(from, !restored)
    }
    await control.locator('button.character-trigger').click()
    await control.getByRole('dialog').getByRole('button', {name: new RegExp('、3D、' + to.name.replaceAll('.', '\\.') + '$')}).click()
    await displayed(to, checkPreferences && !restored)
    console.log('Five models, 3D costume switch, inputs and outputs idle.')
  } finally {
    await app.close()
    await until(() => !existsSync(join(slot, 'slot.lock')), 'clean shutdown')
  }
}

await verify(normal, furisode)
await verify(furisode, normal)
