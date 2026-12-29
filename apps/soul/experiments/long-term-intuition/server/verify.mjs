// Local smoke test with the prepared recordings. Never print the text or IDs.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { comparePair } from '../engine/replay.mjs'
import { clips } from './catalog.mjs'
import { createServer } from './main.mjs'

const server = createServer().listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
async function get(path, status = 200, options) {
  const response = await fetch(origin + path, options)
  assert.equal(response.status, status)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  return response
}

let pairs = 0, sources = 0, speech = 0
try {
  for (const clipId of clips.keys()) {
    const manifest = await (await get('/api/clip/' + clipId)).json()
    assert.equal(manifest.clipId, clipId)
    assert.ok(manifest.speech.every(s => s.speaker === 'you' && s.availableMs >= s.endMs))
    speech += manifest.speech.length
    const video = '/video/' + clipId
    const size = Number((await get(video, 200, { method: 'HEAD' })).headers.get('content-length'))
    assert.ok(size > 1000)
    const head = await get(video, 206, { headers: { Range: 'bytes=0-15' } })
    assert.equal(head.headers.get('content-range'), 'bytes 0-15/' + size)
    assert.equal(Buffer.from(await head.arrayBuffer()).toString('ascii', 4, 8), 'ftyp')
    const tail = await get(video, 206, { headers: { Range: 'bytes=-32' } })
    assert.equal((await tail.arrayBuffer()).byteLength, 32)
    await get(video, 416, { headers: { Range: 'bytes=' + size + '-' } })

    const docs = new Map()
    for (const snapshot of ['month-earlier', 'previous-day']) {
      const filename = new URL('../tmp/memory/' + clipId + '/' + snapshot + '.json', import.meta.url)
      docs.set(snapshot, JSON.parse(await readFile(filename, 'utf8')))
    }
    for (const method of ['semantic', 'lexical', 'visual', 'combined']) {
      for (const grain of ['moment', 'sequence', 'episode']) {
        for (const basis of ['month-earlier', 'snapshot']) {
          const route = ['/api/pair', clipId, method, grain, basis].join('/')
          const pair = await (await get(route)).json()
          assert.ok(pair.method === method && pair.grain === grain && pair.basis === basis)
          const run = comparePair(pair)
          assert.equal(run.comparison.length, method === 'visual' ? 300 : manifest.speech.length)
          pairs++
          for (const side of [run.earlier, run.recent]) {
            const memory = docs.get(side.snapshot)
            assert.ok(side.commit === memory.commit && side.cutoffExclusive === memory.cutoffExclusive &&
              side.committedAt === memory.committedAt)
            const candidate = side.events.find(e => e.contributors.length).contributors[0]
            const path = ['/api/source', clipId, side.snapshot, candidate.id].join('/')
            const entry = await (await get(path)).json()
            assert.ok(entry.id === candidate.id && entry.experienceId === candidate.experienceId &&
              entry.snapshot === side.snapshot && entry.commit === side.commit && entry.grain === grain)
            const doc = memory.documents.find(d => entry.path === d.path && entry.blob === d.blob)
            const start = entry.startOffset - entry.before.length
            const end = entry.endOffset + entry.after.length
            assert.ok(doc.text.slice(start, end) === entry.before + entry.text + entry.after)
            assert.ok(doc.text.slice(entry.excerptStart, entry.excerptEnd) === entry.excerpt)
            sources++
          }
        }
      }
    }
  }
  console.log({ clips: clips.size, speech, pairs, sources })
} finally {
  server.close()
}
