import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { checkBytes, freeze } from './freeze.mjs'

const first = { path: 'demo/2026-12-14.md', date: '2026-12-14', blob: 'aa', text: '前\n\n本文\n後\n' }
const next = { ...first, blob: 'bb', text: first.text + '追記' }
function fixture(clipId, broadcastDate, documents, commit = 'cc') {
  const digest = createHash('sha256').update(JSON.stringify(documents)).digest('hex')
  const pin = { clipId, broadcastDate, commit, digest }
  const source = { clipId, broadcastDate, commit, documents, snapshot: 'previous-day',
    committedAt: '2026-12-15T23:59:59+09:00', cutoffExclusive: broadcastDate + 'T00:00:00+09:00',
    unavailable: null }
  return { pin, source }
}

test('reuses a blob only once in chronological order and keeps each edition independently traceable', () => {
  const a = fixture('a', '2026-12-16', [first])
  const b = fixture('b', '2026-12-17', [first, { ...next, path: 'more/2026-12-14.md' }], 'dd')
  const c = fixture('c', '2026-12-18', [next], 'ee')
  const result = freeze([b.source, c.source, a.source], [c.pin, b.pin, a.pin])
  assert.deepEqual(result.map(r => r.firstSeenBlobs), [['aa'], ['bb'], []])
  assert.deepEqual(result[0].evidence, ['cc:demo/2026-12-14.md'])
  assert.equal(result[0].version, 'cc')
  assert.equal(result[0].documents[0].text, first.text)
  assert.equal(result[2].documents[0].text, next.text)
  assert.deepEqual(result[0].missing, [])
})

test('rejects a later version, cutoff equality, month-old fallback and missing material', () => {
  const { pin, source } = fixture('a', '2026-12-16', [first])
  for (const change of [{ commit: 'dd' }, { committedAt: '2026-12-15T15:00:00Z' },
    { cutoffExclusive: '2026-12-17T00:00:00+09:00' }, { snapshot: 'month-earlier' },
    { unavailable: 'no-prior-commit' }, { documents: [] }, { broadcastDate: '2026-12-17' }]) {
    assert.throws(() => freeze([{ ...source, ...change }], [pin]), /revision/)
  }
  const future = fixture('a', '2026-12-16', [{ ...first, date: '2026-12-16' }])
  assert.throws(() => freeze([future.source], [future.pin]), /contents/)
})

test('rejects changed paths, blob IDs, text and damaged local copies without exposing the text', () => {
  const { pin, source } = fixture('a', '2026-12-16', [first])
  for (const change of [{ path: 'wrong' }, { blob: 'ab' }, { text: '違う' }]) {
    assert.throws(() => freeze([{ ...source, documents: [{ ...first, ...change }] }], [pin]), /contents/)
  }
  checkBytes('aa.txt', Buffer.from(first.text), first.text)
  assert.throws(() => checkBytes('aa.txt', Buffer.from(next.text), first.text), /^Error: Changed frozen file aa.txt$/)
})
