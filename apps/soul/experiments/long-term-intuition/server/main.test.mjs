import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { request } from 'node:http'
import { test } from 'node:test'
import { clips, createCatalog, sourceIndex } from './catalog.mjs'
import { byteRange, createServer } from './main.mjs'

const clip = clips.get('elden')
const snapshot = 'previous-day'
const id = 'a'.repeat(24)
const unused = 'b'.repeat(24)
const sourcePath = '/api/source/elden/previous-day/' + id

function fixture() {
  const base = { clipId: clip.clipId, snapshot, commit: 'revision' }
  const doc = { path: 'folder/day.md', date: '2026-12-13', blob: 'b',
    text: 'excluded\n1\n2\n3\n前半。本文。後半。\n4\n5\n6\nexcluded' }
  const memory = { ...base, broadcastDate: clip.broadcastDate, documents: [doc],
    cutoffExclusive: '2026-12-16T00:00:00+09:00', committedAt: '2026-12-15T23:59:00+09:00' }
  const start = doc.text.indexOf('本文')
  const passage = { id, grain: 'moment', experienceId: 'one', path: doc.path, blob: doc.blob, date: doc.date,
    startOffset: start, endOffset: start + 3, excerptStart: start, excerptEnd: start + 2,
    text: '本文。', excerpt: '本文' }
  const passages = { ...base, experiences: [passage, { ...passage, id: unused }] }
  const matches = { ...base, results: [{ grain: 'moment', candidates: [],
    earlierCandidates: [{ id, experienceId: 'one' }] }] }
  return { memory, passages, matches }
}

test('only ranked IDs resolve, with exact adjacent text bounded to three surrounding lines', () => {
  const { memory, passages, matches } = fixture()
  const index = sourceIndex(clip, snapshot, memory, passages, matches)
  assert.equal(index.lookup(unused), null)
  assert.deepEqual(index.lookup(id), { ...passages.experiences[0], clipId: clip.clipId, snapshot,
    commit: 'revision', before: '1\n2\n3\n前半。', after: '後半。\n4\n5\n6' })
})

test('wrong revision, cutoffs, annotation, blob, passage, excerpt and path fail closed', () => {
  for (const change of [
    x => { x.matches.commit = 'other' },
    x => { x.memory.clipId = 'arknights' },
    x => { x.passages.snapshot = 'month-earlier' },
    x => { x.memory.cutoffExclusive = '2026-12-17T00:00:00+09:00' },
    x => { x.memory.committedAt = x.memory.cutoffExclusive },
    x => { x.passages.experiences[0].experienceId = 'other' },
    x => { x.passages.experiences[0].grain = 'episode' },
    x => { x.memory.documents[0].blob = 'other' },
    x => { x.passages.experiences[0].text = '別の本文' },
    x => { x.passages.experiences[0].excerpt = '他' },
    x => { x.passages.experiences[0].path = '../other.md' },
  ]) {
    const data = fixture()
    change(data)
    assert.throws(() => sourceIndex(clip, snapshot, data.memory, data.passages, data.matches).lookup(id))
  }
})

test('concurrent requests share a snapshot and do not cross to a different clip', async () => {
  const { memory, passages, matches } = fixture()
  const calls = []
  const catalog = createCatalog(async name => {
    calls.push(name)
    if (name.includes('matching')) return matches
    return name.endsWith('-experiences.json') ? passages : memory
  })
  const get = () => catalog.source('elden', snapshot, id)
  const [a, b] = await Promise.all([get(), get()])
  assert.deepEqual(a, b)
  assert.equal(calls.length, 3)
  await assert.rejects(catalog.source('arknights', snapshot, id))
})

test('single byte range supports seeks, suffix and invalid ranges', () => {
  assert.deepEqual(byteRange('bytes=0-0', 10), { start: 0, end: 0 })
  for (const range of ['bytes=6-', 'bytes=6-15', 'bytes=-4']) {
    assert.deepEqual(byteRange(range, 10), { start: 6, end: 9 })
  }
  for (const range of ['bytes=-', 'bytes=10-', 'bytes=4-2', 'bytes=-0', 'bytes=1-2,5-8', 'items=1-2']) {
    assert.equal(byteRange(range, 10), null)
  }
})

async function start(t, catalog = {}) {
  const server = createServer(catalog)
  assert.throws(() => server.listen(0, '0.0.0.0'))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const { address, port } = server.address()
  assert.equal(address, '127.0.0.1')
  function get(path, headers = {}, method = 'GET') {
    return new Promise((resolve, reject) => {
      request({ host: address, port, path, method, headers }, res => {
        let text = ''
        res.setEncoding('utf8')
        res.on('data', part => { text += part })
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }))
      }).on('error', reject).end()
    })
  }
  return { get, origin: 'http://' + address + ':' + port }
}

test('same-origin and direct read only, no external framing or cross-site data', async t => {
  const { get, origin } = await start(t, { source: async () => ({ excerpt: '一節' }) })
  const response = await get(sourcePath, { Origin: origin, Referer: origin + '/', 'Sec-Fetch-Site': 'same-origin' })
  assert.equal(response.status, 200)
  assert.deepEqual(JSON.parse(response.text), { excerpt: '一節' })
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.equal(response.headers['cross-origin-resource-policy'], 'same-origin')
  assert.equal(response.headers['access-control-allow-origin'], undefined)
  assert.match(response.headers['content-security-policy'], /frame-ancestors 'none'/)
  assert.equal((await get('/engine/replay.mjs', { 'Sec-Fetch-Site': 'none' })).status, 200)
  for (const headers of [
    { Host: 'example.com' }, { Origin: 'null' }, { Origin: 'https://example.com' },
    { Origin: 'http://127.0.0.1:1' }, { Referer: origin + '.example.com/' },
    { 'Sec-Fetch-Site': 'same-site' }, { 'Sec-Fetch-Site': 'cross-site' },
  ]) {
    const reply = await get(sourcePath, headers)
    assert.equal(reply.status, 403)
    assert.equal(reply.text, '')
  }
  assert.equal((await get(sourcePath, {}, 'POST')).status, 405)
  assert.equal((await get(sourcePath, {}, 'HEAD')).text, '')
})

test('external links open only the static top-level document, never private data or embedded pages', async t => {
  const { get } = await start(t)
  const link = {
    Referer: 'https://example.com/', 'Sec-Fetch-Site': 'cross-site',
    'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document',
  }
  const page = await get('/', link)
  assert.equal(page.status, 200)
  assert.equal(page.text, await readFile(new URL('../web/index.html', import.meta.url), 'utf8'))
  assert.equal(page.headers['cross-origin-opener-policy'], 'same-origin')
  assert.equal(page.headers['cross-origin-resource-policy'], 'same-origin')
  assert.equal(page.headers['cache-control'], 'no-store')
  assert.equal(page.headers['x-frame-options'], 'DENY')
  assert.equal(page.headers['access-control-allow-origin'], undefined)
  assert.match(page.headers['content-security-policy'], /frame-ancestors 'none'/)
  assert.equal((await get('/', { ...link, Host: 'example.com' })).status, 403)
  assert.equal((await get('/', link, 'HEAD')).status, 403)
  for (const [mode, dest] of [['navigate', 'iframe'], ['navigate', 'frame'], ['cors', 'document'], ['no-cors', 'image']]) {
    assert.equal((await get('/', { ...link, 'Sec-Fetch-Mode': mode, 'Sec-Fetch-Dest': dest })).status, 403)
  }
  for (const path of [
    '/?param=1', '/web/app.mjs', '/web/style.css', '/engine/replay.mjs', '/memory/contributions.mjs',
    '/video/elden', '/api/clip/elden', '/api/pair/elden/semantic/moment/month-earlier', sourcePath,
  ]) assert.equal((await get(path, link)).status, 403, path)
})

test('raw path allowlist rejects directory and query tricks before reading data', async t => {
  const { get } = await start(t)
  for (const path of [
    '/tmp/stimuli/elden/replay.mp4', '/web/../server/main.mjs', '/web/%2e%2e/server/main.mjs',
    '/web/app.mjs?name=other', '/web/other.mjs', '/memory/prepare.mjs',
    '/video/other', '/video/elden/../other', '/api/clip/elden%2f..', '/api/clip/other',
    '/api/source/elden/HEAD/' + id, sourcePath + '/more', sourcePath + '?path=../other.md',
    '/api/pair/elden/semantic/moment/future', '/api/pair/elden/other/moment/snapshot',
  ]) assert.equal((await get(path)).status, 404, path)
})

test('missing IDs and internal errors cannot echo file contents or paths', async t => {
  const { get } = await start(t, { source: async () => null, clip: async () => { throw new Error('secret') } })
  assert.equal((await get(sourcePath)).status, 404)
  const response = await get('/api/clip/elden')
  assert.equal(response.status, 500)
  assert.doesNotMatch(response.text, /secret/)
})
