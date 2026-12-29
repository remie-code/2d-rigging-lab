import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { request } from 'node:http'
import { test } from 'node:test'
import { indexClip } from './catalog.mjs'
import { byteRange, createServer } from './main.mjs'

function fixture() {
  const meta = { schemaVersion: 1, clipId: 'elden', version: 'v1' }
  const documents = ['first', 'second'].map(path => ({ path, text: '前\n' + path + '\n後', blob: path }))
  const snapshot = { ...meta, snapshot: 'previous-day', commit: 'v1', broadcastDate: '2026-12-16',
    cutoffExclusive: '2026-12-16T00:00:00+09:00', committedAt: '2026-12-15T12:00:00+09:00',
    documents, documentsSha256: createHash('sha256').update(JSON.stringify(documents)).digest('hex') }
  const sources = documents.map(({ path, blob }) => ({ path, blob, startLine: 2, endLine: 2 }))
  const experience = { experienceId: 'used', sources, A: ['first', 'second'], B: ['flow'], C: ['scene'], D: ['dialogue'] }
  const past = { ...meta, experiences: [experience, { ...experience, experienceId: 'unused' }] }
  const links = { ...meta, sourceIndices: { used: { A: [0, 1], B: [1], C: [0], D: [0] } } }
  const point = { pointId: 'elden:0', availableMs: 1000 }
  const inputs = { ...meta, points: [point] }
  const result = { ...meta, points: [{ ...point, conditions: { 'E-I': { candidates: [{ experienceId: 'used' }] } } }] }
  return { result, inputs, past, links, snapshot }
}
const index = f => indexClip('elden', f.result, f.inputs, f.past, f.links, f.snapshot)

test('B and C of one merged experience can resolve to different originals', () => {
  const data = index(fixture())
  const { sourceIndices } = data.cue('used')
  assert.deepEqual(data.source('used', sourceIndices.B[0]),
    { path: 'second', startLine: 2, endLine: 2, lines: ['前', 'second', '後'] })
  assert.equal(data.source('used', sourceIndices.C[0]).path, 'first')
  assert.equal(data.cue('unused'), undefined)
  assert.equal(data.source('unused', 0), undefined)
  assert.equal(data.source('used', 2), undefined)
})

test('mixed versions, future material, changed time, rows, blobs and links fail closed', () => {
  for (const change of [
    f => { f.result.version = 'other' }, f => { f.links.clipId = 'arknights' },
    f => { f.snapshot.committedAt = f.snapshot.cutoffExclusive },
    f => { f.inputs.points[0].availableMs++ },
    f => { f.snapshot.documents[0].text += 'changed' },
    f => { f.past.experiences[0].sources[0].blob = 'wrong' },
    f => { f.past.experiences[0].sources[0].endLine = 5 },
    f => { f.links.sourceIndices.used.B = [2] },
    f => { f.result.points[0].conditions['E-I'].candidates[0].experienceId = 'missing' },
  ]) {
    const f = fixture()
    change(f)
    assert.throws(() => index(f))
  }
})

test('single byte ranges and seek limits', () => {
  for (const header of ['bytes=7-', 'bytes=-3', 'bytes=7-11']) {
    assert.deepEqual(byteRange(header, 10), { start: 7, end: 9 })
  }
  for (const header of ['bytes=-0', 'bytes=10-', 'bytes=2-1', 'bytes=1-2,3-4']) {
    assert.equal(byteRange(header, 10), null)
  }
})

test('only explicit routes and local same-origin requests can read materials', async t => {
  const server = createServer(() => index(fixture()))
  assert.throws(() => server.listen(0, '0.0.0.0'))
  server.listen(0)
  await once(server, 'listening')
  t.after(() => server.close())
  const port = server.address().port
  const get = (path, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, path, headers, method }, async res => {
      let text = ''
      for await (const chunk of res) text += chunk
      resolve({ status: res.statusCode, text, headers: res.headers })
    }).on('error', reject).end()
  })
  const path = '/api/source/elden/used/1'
  const response = await get(path)
  assert.equal(response.status, 200)
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.equal(JSON.parse(response.text).path, 'second')
  assert.equal((await get('/api/cue/elden/used')).status, 200)
  assert.equal((await get('/api/clip/elden')).status, 200)
  assert.equal((await get(path, {}, 'POST')).status, 405)
  for (const headers of [{ host: 'bad.example' }, { origin: 'https://bad.example' },
    { 'sec-fetch-site': 'cross-site' }, { referer: 'http://127.0.0.1:4179/' }]) {
    assert.equal((await get(path, headers)).status, 403)
  }
  for (const target of ['/tmp/recall/past/elden.json', '/recall/server/main.mjs', '/api/clip/unknown',
    '/api/cue/elden/unused', '/api/source/elden/used/01', '/api/source/elden/used/2',
    '/api/source/elden/../0', '/api/source/elden/%2e%2e/0', '/video/other']) {
    assert.equal((await get(target)).status, 404)
  }
})
