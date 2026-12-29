import assert from 'node:assert/strict'
import { clips, createCatalog } from './catalog.mjs'

const base = 'http://127.0.0.1:43782'
const get = async (path, options, expected = 200) => {
  const r = await fetch(base + path, options)
  assert.equal(r.status, expected)
  assert.equal(r.headers.get('cache-control'), 'no-store')
  return r
}

for (const path of ['/', '/recall/web/style.css', '/recall/web/app.mjs', '/recall/web/model.mjs',
  '/engine/replay.mjs', '/memory/contributions.mjs']) {
  await (await get(path)).arrayBuffer()
}
const catalog = createCatalog()
let points = 0, candidates = 0, separate = 0
for (const id of clips.keys()) {
  const local = await catalog(id)
  const data = await (await get('/api/clip/' + id)).text()
  assert.ok(data === local.clip, 'Reload server after changing the local materials')
  const { result, inputs } = JSON.parse(data)
  points += inputs.points.length
  let separateSample
  for (const p of result.points) {
    for (const { candidates: rows } of Object.values(p.conditions)) {
      for (const row of rows) {
        candidates++
        const { experienceId, semantic, visual } = row
        const { sourceIndices, experience } = local.cue(experienceId)
        const refs = Object.entries(semantic)
        if (visual) refs.push(['A', visual])
        for (const [key, { index }] of refs) {
          const n = sourceIndices[key][index]
          const { lines, startLine, endLine } = local.source(experienceId, n)
          assert.ok(lines.slice(startLine - 1, endLine).join('\n') === experience.A[n])
        }
        if (semantic.B && semantic.C && sourceIndices.B[semantic.B.index] !== sourceIndices.C[semantic.C.index]) {
          separate++
          separateSample ??= experienceId
        }
      }
    }
  }
  const sample = separateSample ?? result.points[0].conditions['A-I'].candidates[0].experienceId
  const cue = await (await get('/api/cue/' + id + '/' + sample)).json()
  assert.ok(JSON.stringify(cue) === JSON.stringify(local.cue(sample)))
  for (const i of cue.experience.sources.keys()) {
    const source = await (await get('/api/source/' + id + '/' + sample + '/' + i)).json()
    assert.ok(JSON.stringify(source) === JSON.stringify(local.source(sample, i)))
  }
  const video = '/video/' + id
  const head = await get(video, { method: 'HEAD' })
  const size = Number(head.headers.get('content-length'))
  assert.ok(size > 2048)
  const chunk = await get(video, { headers: { Range: 'bytes=1024-2047' } }, 206)
  assert.equal(chunk.headers.get('content-range'), 'bytes 1024-2047/' + size)
  assert.equal((await chunk.arrayBuffer()).byteLength, 1024)
  await get(video, { headers: { Range: 'bytes=' + size + '-' } }, 416)
  console.log(id, inputs.points.length, 'points, cue/source and video seek OK')
}
assert.equal(points, 69)
assert.equal(candidates, points * 20 * 30)
console.log({ points, candidates, separate })
