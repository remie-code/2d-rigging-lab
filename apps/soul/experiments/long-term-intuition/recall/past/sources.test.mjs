import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { parseShard, project } from './cues.mjs'
import { sourceMap } from './sources.mjs'

const documents = ['001', '002', '003'].map(id => ({ id, path: id + '.md', blob: id, text: '原文' + id }))
const edition = { clipId: 'demo', version: 'abc', broadcastDate: '2026-12-16', documents }
const rows = parseShard({ id: '001', docs: documents }, [
  ['001', 1, 1, ['同じ', '追加'], ['状況'], ['会話']],
  ['002', 1, 1, [], ['状況'], ['会話'], { B: '不明' }],
  ['003', 1, 1, ['同じ'], ['状況', '他'], ['会話', '続き']],
].map(r => JSON.stringify(r)).join('\n'))
const merges = [[rows[2].experienceId, rows[0].experienceId]]
const bytes = value => Buffer.from(JSON.stringify(value) + '\r\n')

test('tracks repeated phrases by shard and source order, including empty arrays and raw CRLF bytes', () => {
  const raw = bytes(project(edition, rows, merges))
  const map = sourceMap(edition, rows, merges, raw)
  assert.deepEqual(map.sourceIndices, {
    [rows[0].experienceId]: { A: [0, 1], B: [0, 0, 1], C: [0, 1, 1], D: [0, 1, 1] },
    [rows[1].experienceId]: { A: [0], B: [], C: [0], D: [0] },
  })
  assert.equal(map.cuesSha256, createHash('sha256').update(raw).digest('hex'))
})

test('keeps only sources in the edition and renumbers surviving members', () => {
  const subset = { ...edition, documents: documents.slice(2) }
  const map = sourceMap(subset, rows, merges, bytes(project(subset, rows, merges)))
  assert.deepEqual(map.sourceIndices, {
    [rows[2].experienceId]: { A: [0], B: [0], C: [0, 0], D: [0, 0] },
  })
})

test('rejects stale cue text, edition, source order, or merge decisions', () => {
  const saved = project(edition, rows, merges)
  const raw = bytes(saved)
  assert.throws(() => sourceMap(edition, rows, [], raw), /do not match/)
  assert.throws(() => sourceMap({ ...edition, version: 'def' }, rows, merges, raw), /do not match/)
  for (const key of ['sources', 'A', 'B', 'C', 'D']) {
    const changed = structuredClone(saved)
    const values = changed.experiences[0][key]
    const j = key === 'B' ? 1 : values.length - 1
    const first = values[0]
    values[0] = values[j]
    values[j] = first
    assert.throws(() => sourceMap(edition, rows, merges, bytes(changed)), /do not match/)
  }
})
