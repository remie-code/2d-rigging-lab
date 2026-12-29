// Only synthetic frames. Real device metadata stays in memory.
const assert = require('node:assert/strict')
const { spawn, spawnSync } = require('node:child_process')
const { join } = require('node:path')
const { once } = require('node:events')
const { createInterface } = require('node:readline')
const { setTimeout: wait } = require('node:timers/promises')
const out = process.argv[2]
const test = join(out, 'live-test.exe')
const now = () => process.hrtime.bigint() / 1000n

for (let i = 0; i < 5; i++) {
  const start = now()
  const p = spawnSync(test, ['clock'], { timeout: 3000 })
  const end = now()
  assert.equal(p.status, 0)
  const stamp = BigInt(p.stdout.toString().trim())
  assert(stamp >= start && stamp <= end)
}

const listing = spawnSync(join(out, 'rtmw-camera.exe'), ['--list'], { timeout: 5000 })
assert.equal(listing.status, 0)
assert(listing.stdout.length <= 1024 * 1024)
const devices = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(listing.stdout))
assert(Array.isArray(devices))
for (const device of devices) {
  assert(typeof device.id === 'string' && device.id.length > 0)
  assert(typeof device.name === 'string' && device.name.length > 0)
}

async function synthetic() {
  const child = spawn(test, ['preview'], { windowsHide: true })
  const timer = setTimeout(() => child.kill(), 6000)
  const exited = once(child, 'exit')
  try {
    let frame = 0
    let enabled = false
    const preview = []
    createInterface({ input: child.stdout }).on('line', line => {
      if (line === 'ready') return
      const [seq, state] = line.split(' ')
      frame = Number(seq)
      enabled = state === 'on'
    })
    createInterface({ input: child.stderr }).on('line', line => {
      assert(Buffer.byteLength(line) <= 128 * 1024)
      const { seq, preview: encoded } = JSON.parse(line)
      const jpeg = Buffer.from(encoded, 'base64')
      assert.equal(jpeg.toString('base64'), encoded)
      assert.equal(jpeg.readUInt16BE(0), 0xffd8)
      assert.equal(jpeg.readUInt16BE(jpeg.length - 2), 0xffd9)
      const sof = jpeg.indexOf(Buffer.from([0xff, 0xc0]))
      assert(sof >= 0)
      assert.equal(jpeg.readUInt16BE(sof + 5), 180)
      assert.equal(jpeg.readUInt16BE(sof + 7), 320)
      assert(Number.isSafeInteger(seq) && seq > (preview.at(-1) ?? 0))
      preview.push(seq)
    })
    await wait(400)
    assert(frame > 0 && !enabled && !preview.length)
    const before = frame
    child.stdin.write('P')
    await wait(850)
    assert(enabled && preview.length >= 2 && preview.length <= 5 && preview[0] > before)
    child.stdin.write('p')
    await wait(200)
    const stopped = preview.length
    await wait(350)
    assert(!enabled && preview.length === stopped && frame > preview.at(-1))
    child.stdin.write('P')
    await wait(350)
    assert(enabled && preview.length > stopped)
    child.stdin.end()
    assert.equal((await exited)[0], 0)
  } finally {
    clearTimeout(timer)
    if (child.exitCode === null) child.kill()
  }
}

synthetic().then(() => console.log('QPC, enumeration and preview control passed'))
