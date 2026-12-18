import test from 'node:test'
import assert from 'node:assert/strict'
import { createSocket } from 'node:dgram'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { archive, Recorder, inspect, valid, steps } from './recorder.mjs'
import { at, replay } from './replay.mjs'
import { listen } from './server.mjs'
import { IFACIALMOCAP_UDP_START_REQUEST_V2 } from '../../apps/runtime-player/src/main/controllers/tracking/input-adapters/ifacialmocap/ifacialmocap-udp-start-request.ts'

const frame = Buffer.from('jawOpen&45|mouthSmile_L-22|=head#1,2,3,4,5,6|rightEye#3,4,5|sendDataVersion=v2|')
const local = '127.0.0.1'
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'mock-recorder-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = archive(dir, 'mock')
  const rec = new Recorder(store)
  return { rec, store, dir }
}

test('seven segments exclude countdown, persist original packet bytes in order and reload', t => {
  const { rec, store, dir } = fixture(t)
  assert.deepEqual(steps.map(s => s[1]), [10,10,10,10,10,15,30])
  let now = 0
  rec.receive(now, frame)
  rec.start(now)
  for (const [i, [, sec]] of steps.entries()) {
    rec.receive(now + 2999, Buffer.from('bad'))
    assert.deepEqual(rec.tick(now), { index:i, remaining:3000, preparing:true })
    now += 3000
    for (let ms = 0; ms < sec * 1000; ms += 20) rec.receive(now + ms, frame)
    now += sec * 1000
    rec.receive(now, Buffer.from('excluded'))
    const take = store.read(i)
    assert.equal(take.source, 'mock')
    assert.equal(take.frames.length, sec * 50)
    take.frames.forEach(({ ms, raw }, n) => {
      assert.equal(ms, n * 20)
      assert.deepEqual(Buffer.from(raw, 'base64'), frame)
    })
  }
  assert.equal(now, 116000)
  assert.equal(rec.tick(now), null)
  assert.equal(new Recorder(store).results.filter(r => r.ok).length, 7)
  assert.throws(() => archive(dir, 'live').read(0))
})

test('cancel during preparation and capture, retry only failed segment, retain completed data', t => {
  const { rec, store } = fixture(t)
  rec.receive(0, frame)
  rec.start(0)
  rec.stop()
  assert.equal(rec.tick(1000), null)
  rec.receive(1000, frame)
  rec.start(1000)
  for (let i = 4000; i < 14000; i += 50) rec.receive(i, frame)
  rec.tick(14000)
  const saved = store.read(0)
  rec.tick(27000)
  assert.equal(rec.results[1].count, 0)
  rec.receive(30000, frame)
  rec.stop()
  assert.equal(store.summaries()[2], null)
  assert.throws(() => rec.start(30000, 0))
  rec.start(30000, 1)
  rec.receive(33000, frame)
  rec.stop()
  assert.equal(store.read(1).frames.length, 0)
  rec.receive(34000, frame)
  rec.start(34000, 1)
  for (let i = 37000; i < 47000; i += 50) rec.receive(i, frame)
  assert.equal(rec.tick(47000), null)
  assert.equal(rec.results[1].ok, true)
  assert.deepEqual(store.read(0), saved)
})

test('malformed, empty, invalid UTF-8 and missing leading, interior and trailing samples', () => {
  for (const input of ['', 'bad', 'sendDataVersion=v2', 'head#1,2', 'jawOpen-1|bad']) {
    assert.equal(valid(Buffer.from(input)), false)
  }
  assert.equal(valid(Buffer.from([255])), false)
  assert.equal(valid(Buffer.from('jawOpen-80|trackingStatus-1|')), true)
  const raw = frame.toString('base64')
  assert.deepEqual(inspect({ durationMs:600, frames:[{ ms:150, raw }, { ms:400, raw:'' }] }),
    { count:2, invalid:1, maxMs:250, gaps:3, ok:false })
  assert.throws(() => inspect({ durationMs:600, frames:[{ ms:150, raw }, { ms:100, raw }] }))
})

test('frequency, silence and recovery gate start', t => {
  const { rec } = fixture(t)
  assert.throws(() => rec.start(0))
  rec.receive(1, Buffer.from('bad'))
  assert.equal(rec.signal(1).label, '形式不正')
  rec.receive(10, frame)
  assert.equal(rec.signal(20).hz, 2)
  assert.equal(rec.signal(1010).label, '受信停止')
  assert.throws(() => rec.start(1010))
  rec.receive(1020, frame)
  assert.equal(rec.signal(1020).ready, true)
})

test('seek and repeat preserve packet offsets, equal timestamps and end silence', () => {
  const frames = [12, 40, 40, 84].map((ms, i) => ({ ms, i }))
  assert.equal(at(frames, 10), undefined)
  assert.equal(at(frames, 55).i, 2)
  let now = 0, next, done = false
  const emitted = []
  replay({ frames, durationMs:100 }, f => emitted.push([now, f.i]), () => now < 200,
    () => { done = true }, () => now, (fn, delay) => { next = () => { now += delay; fn() } })
  for (let i = 0; i < 15 && !done; i++) next()
  assert.deepEqual(emitted, [[12,0],[40,1],[40,2],[84,3],[112,0],[140,1],[140,2],[184,3]])
  assert.equal(now, 200)
  assert.ok(done)
})

async function setup(t, rec, port, target, clock) {
  const { server, udp } = listen(rec, local, port, target, clock)
  t.after(() => { if (server.listening) server.close() })
  const bound = once(udp, port ? 'error' : 'listening')
  await Promise.all([once(server, 'listening'), bound])
  const origin = 'http://' + local + ':' + server.address().port
  const post = async path => {
    const res = await fetch(origin + '/' + path, { method:'POST', headers:{ origin, 'X-Recorder':'1' } })
    assert.equal(res.status, 200)
    return res.json()
  }
  return { post, udp, origin }
}

test('mock loopback V2 request, packet, HTTP capture, reload, replay, stop and conflict', { timeout:5000 }, async t => {
  const { rec } = fixture(t)
  const phone = createSocket('udp4')
  phone.bind(0, local)
  t.after(() => phone.close())
  await once(phone, 'listening')
  let now = 0
  const { post, udp, origin } = await setup(t, rec, 0, phone.address().port, () => now)
  assert.equal((await fetch(origin + '/start', { method:'POST' })).status, 403)
  for (const path of ['/', '/ui.mjs', '/replay.mjs']) assert.equal((await fetch(origin + path)).status, 200)
  const request = once(phone, 'message')
  await post('connect?' + local)
  assert.equal((await request)[0].toString(), IFACIALMOCAP_UDP_START_REQUEST_V2)
  const send = async () => {
    const received = once(udp, 'message')
    phone.send(frame, udp.address().port, local)
    await received
  }
  await send()
  assert.equal((await post('start')).active.preparing, true)
  const refused = await fetch(origin + '/exit', { method:'POST', headers:{ origin, 'X-Recorder':'1' } })
  assert.equal(refused.status, 400)
  now = 3012.5
  await send()
  now = 13000
  assert.equal((await post('state')).results[0].gaps, 1)
  const take = await post('read?0')
  assert.deepEqual(Buffer.from(at(take.frames, 12.5).raw, 'base64'), frame)
  assert.equal((await post('stop')).active, null)
  const conflict = await setup(t, fixture(t).rec, udp.address().port, phone.address().port)
  assert.match((await conflict.post('state')).status, /Player/)
  const closed = once(udp, 'close')
  assert.equal((await post('exit')).closed, true)
  await closed
})
