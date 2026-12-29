import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseShard, project } from './cues.mjs'
import { format, inputs } from './inputs.mjs'

const doc = { id: '001', path: 'a.md', blob: 'a', text: '# 題\n\n　前段\n\n後段。\n' }
const other = { id: '002', path: 'b.md', blob: 'b', text: '振り返り' }
const bundle = { id: '001', docs: [doc] }
const entry = ['001', 3, 5, ['最初', '別の流れ'], ['状況'], ['会話']]
const later = ['002', 1, 1, ['別の記録'], ['仮説'], ['仮の会話']]
const encode = (...rows) => rows.map(row => JSON.stringify(row)).join('\r\n')

test('blind packets contain numbered nonblank text only and keep first editions apart', () => {
  assert.equal(format(bundle), '【ID 001】\n1\t# 題\n3\t　前段\n5\t後段。\n')
  const documents = Array.from({ length: 114 }, (_, i) => ({ blob: String(i), text: '文'.repeat(3000) }))
  const sets = inputs([{ documents, firstSeenBlobs: documents.map(d => d.blob) },
    { documents: [...documents, other], firstSeenBlobs: ['b'] }])
  assert.deepEqual(sets[0].docs.map(d => d.blob), ['0', '11', '19'])
  assert.deepEqual(sets.at(-1).docs.map(d => d.id), ['115'])
  assert.equal(new Set(sets.flatMap(s => s.docs.map(d => d.blob))).size, 115)
})

test('extracts A verbatim and permits independent flows and paired hypothetical conversations', () => {
  const [result] = parseShard(bundle, encode(entry))
  assert.deepEqual(result.A, ['　前段\n\n後段。'])
  assert.deepEqual(result.sources, [{ path: 'a.md', blob: 'a', startLine: 3, endLine: 5 }])
  assert.deepEqual(result.B, entry[3])
  const split = parseShard(bundle, encode(entry, [...entry.slice(0, 3), ['別件'], ['a', 'b'], ['c', 'd']]))
  assert.equal(new Set(split.map(r => r.experienceId)).size, 2)
})

test('rejects mixed packets, missing documents, invalid bounds, titles and duplicated rows', () => {
  assert.throws(() => parseShard(bundle, encode(later)), /unknown document/)
  assert.throws(() => parseShard({ ...bundle, docs: [doc, other] }, encode(entry)), /Uncovered/)
  for (const [start, end] of [[0, 3], [3, 7], [3, 2], [1.5, 3], [2, 5], [3, 6], [1, 1]]) {
    assert.throws(() => parseShard(bundle, encode(['001', start, end, ...entry.slice(3)])), /range|heading/)
  }
  assert.throws(() => parseShard(bundle, encode(entry, entry)), /duplicate/)
  assert.throws(() => parseShard(bundle, '{'), /invalid JSON/)
})

test('requires nonempty reasons for absent cues only, and rejects unpaired or blank phrases', () => {
  const head = entry.slice(0, 3)
  const missing = { B: '流れ不明', C: '根拠不足', D: '会話不明' }
  assert.deepEqual(parseShard(bundle, encode([...head, [], [], [], missing]))[0].missing, missing)
  assert.deepEqual(parseShard(bundle, encode([...head, ['流れ'], ['仮説'], [], { D: '例なし' }]))[0].D, [])
  for (const tail of [[[], [], []], [[], [], [], { ...missing, B: ' ' }], [[' '], ['a'], ['b']],
    [['a'], ['b'], ['c'], missing], [['a'], ['b', 'c'], ['d']]]) {
    assert.throws(() => parseShard(bundle, encode([...head, ...tail])), /invalid|mismatch|unpaired/)
  }
})

test('manual groups keep source order and exclude unavailable or revised text before merging', () => {
  const rows = parseShard({ ...bundle, docs: [doc, other] }, encode(entry, later))
  const ids = rows.map(r => r.experienceId)
  const first = { documents: [doc, { ...other, blob: 'old' }] }
  const second = { documents: [doc, other] }
  assert.deepEqual(project(first, rows, [ids]).experiences, [rows[0]])
  assert.deepEqual(project(second, rows).experiences, rows)
  const merged = project(second, rows, [ids]).experiences
  assert.equal(merged.length, 1)
  assert.equal(merged[0].experienceId, ids[0])
  assert.deepEqual(merged[0].A, ['　前段\n\n後段。', '振り返り'])
  assert.deepEqual(merged[0].sources, rows.flatMap(r => r.sources))
  assert.throws(() => project(second, rows, [ids, ids]), /reused/)
  assert.throws(() => project(second, rows, [[ids[0], 'unknown']]), /Unknown/)
})
