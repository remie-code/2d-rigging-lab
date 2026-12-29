import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { comparisonPoints } from '../contract/contract.mjs'
import { match, keys, methods, pastKeys, contexts } from './rank.mjs'
import { summarize } from './summary.mjs'

const args = process.argv.slice(2)
const verify = args.length === 1 && args[0] === '--verify'
assert.ok(!args.length || verify, 'Usage: node recall/matching/run.mjs [--verify]')
const root = new URL('../../tmp/recall/', import.meta.url)
function read(path) {
  const data = readFileSync(new URL(path, root))
  const hash = createHash('sha256').update(data).digest('hex')
  try { return { value: JSON.parse(data), hash } }
  catch { throw new Error('Invalid local JSON ' + path) }
}

function save(name, data) {
  const path = new URL('matching/' + name + '.json', root)
  const text = JSON.stringify(data)
  if (verify) assert.ok(readFileSync(path, 'utf8') === text, 'Result mismatch ' + name)
  else writeFileSync(path, text)
}

function checkSource(past, original, sources, hash) {
  assert.ok(sources.schemaVersion === 1 && sources.cuesSha256 === hash &&
    sources.clipId === past.clipId && sources.version === past.version &&
    original.version === past.version && original.clipId === past.clipId)
  const documents = new Map(original.documents.map(d => [d.path, d]))
  for (const e of past.experiences) {
    const indices = sources.sourceIndices[e.experienceId]
    for (const k of pastKeys) {
      assert.equal(indices[k].length, e[k].length)
      assert.ok(indices[k].every(i => Number.isInteger(i) && i >= 0 && i < e.sources.length))
    }
    for (const [i, s] of e.sources.entries()) {
      const doc = documents.get(s.path)
      assert.ok(doc.blob === s.blob && indices.A[i] === i && s.startLine >= 1 &&
        doc.text.split('\n').slice(s.startLine - 1, s.endLine).join('\n') === e.A[i], 'Source mismatch')
    }
  }
}

function checkResults(result, present, expected) {
  assert.equal(result.points.length, expected.length)
  for (const [i, p] of result.points.entries()) {
    const { inputs } = present.points[i]
    assert.ok(p.pointId === expected[i].pointId && p.availableMs === expected[i].availableMs &&
      inputs.I.events[0].text === expected[i].text, 'Manifest mismatch')
    assert.equal(Object.keys(p.conditions).length, keys.length)
    for (const key of keys) {
      const { candidates, event } = p.conditions[key]
      assert.equal(candidates.length, Math.min(result.count, 30))
      assert.equal(new Set(candidates.map(v => v.experienceId)).size, candidates.length)
      assert.ok(candidates.every((v, j) => v.rank === j + 1 && Number.isFinite(v.score) &&
        (!j || v.score <= candidates[j - 1].score)))
      assert.ok(event.timeMs === p.availableMs && event.accepted === (event.reason === 'accepted'))
      assert.ok(event.contributors.every(v => candidates[v.rank - 1].experienceId === v.experienceId))
      assert.ok(new Set(event.contributors.map(v => v.experienceId)).size === event.contributors.length)
    }
    for (const m of methods) {
      for (const [a, b] of [['I', 'II'], ['II', 'III']]) {
        if (inputs[a].text !== inputs[b].text) continue
        assert.ok(JSON.stringify(p.conditions[m + '-' + a].candidates) ===
          JSON.stringify(p.conditions[m + '-' + b].candidates), 'Same text changed ranks')
      }
    }
    for (const c of contexts) {
      for (const k of ['B', 'C', 'E']) {
        const top = p.conditions[k + '-' + c].candidates.slice(0, 5)
        const fromTrace = p.bce[c].filter(r => r[k].rank <= 5)
        assert.equal(fromTrace.length, top.length)
        assert.ok(fromTrace.every(r => top[r[k].rank - 1].experienceId === r.experienceId))
      }
    }
  }
}

if (!verify) mkdirSync(new URL('matching/', root), { recursive: true })
const clips = read('../../stimuli/clips.json').value.map(clip => {
  const id = clip.clipId
  const { value: past, hash: pastHash } = read('past/' + id + '-cues.json')
  const { value: present, hash: presentHash } = read('present/' + id + '.inputs.json')
  const { value: embedding, hash } = read('embedding/' + id + '.json')
  assert.ok(embedding.clipId === id && embedding.hashes.past === pastHash &&
    embedding.hashes.present === presentHash, 'Stale embedding inputs')
  const { value: sources, hash: sourceHash } = read('past/' + id + '-sources.json')
  checkSource(past, read('past/' + id + '.json').value, sources, pastHash)
  const result = match(past, present, embedding)
  result.hashes = { ...result.hashes, embedding: hash, sources: sourceHash }
  checkResults(result, present, comparisonPoints(clip, read('../stimuli/' + id + '/manifest.json').value))
  console.log(id, result.count, 'experiences,', result.excluded.length, 'excluded,', result.points.length, 'points')
  return { result, past, sources }
})
const summary = summarize(clips)
assert.equal(summary.observed, 69)
assert.equal(keys.length, 20)
for (const { result } of clips) save(result.clipId, result)
save('summary', summary)
console.log(verify ? 'Verified' : 'Saved', summary.observed * keys.length, 'observations')
console.log('accepted', keys.map(k => k + '=' + (summary.conditions[k].reasons.accepted ?? 0)).join(' '))
