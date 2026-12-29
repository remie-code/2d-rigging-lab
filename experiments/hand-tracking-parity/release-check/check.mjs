import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { constants, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

const { _electron } = createRequire(new URL('../../../apps/editor/package.json', import.meta.url))('@playwright/test')
const [run, pack, models] = process.argv.slice(2)
for (const value of [run, pack, models]) assert.match(value, /^[a-f0-9]{32}$/)
const root = join('C:/workspace/remie/private/hand-tracking/product')
const job = join(root, 'D', run)
assert.equal(realpathSync.native(job), job)
assert.equal(process.env.TEMP, join(job, 'temp'))
const release = join(root, 'D', pack, 'win-unpacked')
const clone = join(job, 'no-device')
const native = 'resources/hand-tracking/rtmw-camera.exe'
const fixture = join(clone, 'resources/hand-tracking')
const write = (path, data) => writeFileSync(path, JSON.stringify(data), { flag: 'wx' })
const copy = (source, target, omit) => cpSync(source, target, {
  recursive: true, force: false, errorOnExist: true,
  filter: path => { assert.equal(realpathSync.native(path), path); return path !== omit }
})
const two = join(job, 'partner')
const three = join(job, 'avatar')
copy(join('C:/workspace/remie/rigging/astra-chan/exports/astra-chan-runtime'), two)
copy(join(root, 'B', models, 'models/remie'), three)
assert(existsSync(join(release, native)))
copy(release, clone, join(release, native))
copyFileSync(join(job, 'EmptyDevice.exe'), join(clone, native), constants.COPYFILE_EXCL)

async function until(check, label, timeout = 30000) {
  const end = Date.now() + timeout
  do {
    const value = await check()
    if (value) return value
    await wait(100)
  } while (Date.now() < end)
  throw Error('Timeout: ' + label)
}
function running(pid) {
  assert(Number.isSafeInteger(pid) && pid > 0)
  try { process.kill(pid, 0); return true }
  catch (e) { if (e.code === 'ESRCH') return false; throw e }
}
function stagePids() {
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    'Get-Process -Name Stage3D -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:TEST_STAGE } | Select-Object -ExpandProperty Id; exit 0'],
  { windowsHide: true, encoding: 'utf8', env: { ...process.env, TEST_STAGE: join(clone, 'resources/stage3d/Stage3D.exe') } })
    .trim().split(/\s+/).filter(Boolean).map(Number)
}
function childPids(pid) {
  assert(Number.isSafeInteger(pid))
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    'Get-CimInstance Win32_Process -Filter "ParentProcessId=' + pid + '" | Select-Object -ExpandProperty ProcessId'],
  { windowsHide: true, encoding: 'utf8' }).trim().split(/\s+/).filter(Boolean).map(Number)
}
async function check(name, kind, test) {
  const auto = name === 'auto'
  const profile = join(job, name)
  const slotName = 'w5-' + name
  const slot = join(profile, 'slots', slotName)
  for (const dir of ['channel', 'outputs', 'stage-selection']) mkdirSync(join(slot, dir), { recursive: true })
  write(join(slot, 'input-preferences.json'), {
    version: 1, autoReceive: false, motionMirror: true, receivePort: 49983, iphoneHost: ''
  })
  for (const file of ['channel/auto-open.json', 'outputs/browser.json', 'outputs/spout2.json'])
    write(join(slot, file), { version: 1, enabled: false })
  assert(!existsSync(join(slot, 'hand-tracking.json')))
  if (kind) {
    const directoryPath = kind === '2d' ? two : three
    const packageId = kind === '2d' ? 'pkg_editor_workspace' :
      JSON.parse(readFileSync(join(three, 'model.stage3d.json'))).modelId
    write(join(profile, 'character-registry.json'), {
      version: 3, revision: 1, retired: [], characters: [{ characterId: 'companion', name: 'Companion', editedAt: 1 }],
      models: [{ kind, characterId: 'companion', modelId: 'partner', name: 'Partner', editedAt: 1, directoryPath, packageId }]
    })
    write(join(slot, 'stage-selection/runtime-player.json'), {
      schemaVersion: 'runtime-player-stage-selection-v2', selectedModelId: 'partner', migration: { state: 'complete' },
      recent: [{ characterId: 'companion', kind, modelId: 'partner' }],
      framing: { partner: { coordinateSpace: 'stage-frame-center-v2', zoomScale: 1, pan: { x: 0, y: 0 } } }
    })
  }
  const env = { ...process.env }
  for (const key of Object.keys(env)) if (/^(ELECTRON_|NODE_OPTIONS|STAGE_|RUNTIME_PLAYER_|HAND_REPLAY_)/.test(key)) delete env[key]
  const app = await _electron.launch({
    executablePath: join(kind === '3d' ? clone : release, 'Runtime Player.exe'), cwd: job, timeout: 30000, env,
    args: ['--user-data-dir=' + profile, '--profile=' + slotName, '--role=' + (auto ? 'autonomousHost' : 'trackingHost'),
      '--disable-background-networking', '--remote-debugging-address=127.0.0.1']
  })
  const pids = new Set([app.process().pid])
  const logs = []
  app.process().stderr.on('data', bytes => logs.push(bytes.toString()))
  try {
    const page = id => until(() => app.windows().find(p => p.url().endsWith('/' + id + '/index.html')), id)
    const control = await page('control')
    assert(existsSync(join(slot, 'DevToolsActivePort')))
    assert(control.url().includes('app.asar/'))
    await until(async () => {
      const status = await control.evaluate(async () => (await window.runtimePlayer.characters.read()).status)
      if (status.errorMessage) throw Error('Model load failed')
      return !status.loading && (kind ? status.displayedKind === kind && status.displayedModelId === 'partner' : !status.displayedModelId)
    }, name + ' selection')
    const outputs = await control.evaluate(() => window.runtimePlayer.outputs.getStatus())
    for (const key of ['spout2', 'browser']) assert.equal(outputs[key].state, 'stopped')
    if (!auto) {
      const [face, hand, prefs] = await control.evaluate(() => {
        const p = window.runtimePlayer
        return Promise.all([p.input.getStatus(), p.handTracking.getStatus(), p.inputPreferences.getStatus()])
      })
      assert.equal(face.connectionState, 'idle')
      assert.equal(prefs.preferences.autoReceive, false)
      assert.equal(hand.state, 'off')
      assert.equal(hand.connected, false)
      assert.deepEqual(hand.preferences, { enabled: false, cameraId: null })
    }
    if (kind) {
      await control.evaluate(() => window.runtimePlayer.windows.openSettings())
      const settings = await page('settings')
      const nav = settings.getByTestId('settings-nav')
      await nav.waitFor()
      const button = nav.getByRole('button', { name: 'トラッキング', exact: true })
      if (auto) assert.equal(await button.count(), 0)
      else {
        await button.click()
        await settings.getByTestId('tracking-receive').waitFor()
        if (kind === '2d') assert.equal(await settings.locator('#hand-camera').count(), 0)
      }
      for (const pid of childPids(app.process().pid)) pids.add(pid)
      await test({ control, settings, page, pids })
    }
    console.log(name + ' assertions passed')
  } catch (error) {
    write(join(profile, 'failure.json'), { logs, message: error.stack })
    console.log(name + ' failed: ' + error.message)
    throw error
  } finally {
    try {
      if (!kind) for (const pid of childPids(app.process().pid)) pids.add(pid)
    } finally { await app.close() }
    await until(() => [...pids].every(pid => !running(pid)), name + ' child exit', 5000)
    write(join(profile, 'exited.json'), [...pids])
    console.log(name + ' exited, observed PIDs cleared: ' + pids.size)
  }
}

await check('first', null)
await check('auto', '2d', async ({ control, page }) => {
  const channel = await control.evaluate(() => window.runtimePlayer.channel.getStatus())
  assert(channel.available && !channel.autoOpen && channel.connection.kind === 'closed')
  const stage = await page('stage')
  const seq = () => stage.evaluate(async () => (await window.runtimePlayerStage.liveParameters.getLatestFrame())?.sequence)
  await check('host', '2d', async () => {
    const first = await until(seq, 'autonomous frame')
    await until(async () => (await seq()) > first, 'autonomous progression')
  })
})
await check('empty', '3d', async ({ settings, pids }) => {
  const stage = stagePids()
  assert.equal(stage.length, 1)
  pids.add(stage[0])
  await settings.waitForFunction(() => document.querySelector('#hand-camera option')?.textContent === 'カメラなし')
  assert(existsSync(join(fixture, 'listed')))
  assert.equal(await settings.getByText(/カメラ一覧を取得できません/).count(), 0)
  assert(await settings.locator('#hand-camera').isDisabled())
  assert(await settings.getByRole('button', { name: 'プレビューを表示' }).isDisabled())
  const state = await settings.evaluate(() => window.runtimePlayer.handTracking.update({ enabled: true, cameraId: null }))
  assert.equal(state.connected, false)
  assert.equal(state.state, 'idle')
  write(join(fixture, 'pause'), true)
  await settings.getByRole('button', { name: '一覧を更新' }).click()
  const path = join(fixture, 'pending.pid')
  const pid = await until(() => existsSync(path) && Number(readFileSync(path, 'utf8')), 'pending enumeration', 2500)
  assert(running(pid))
  pids.add(pid)
})
assert.deepEqual(stagePids(), [])
assert(!existsSync(join(fixture, 'unexpected')))
write(join(job, 'result.json'), { pack, models, passed: true })
