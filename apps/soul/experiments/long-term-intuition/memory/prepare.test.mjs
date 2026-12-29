import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cutoffs, snapshots } from './prepare.mjs'

const clips = [{ clipId: 'demo', broadcastDate: '2026-12-16' }]

test('JST cutoff excludes the broadcast day and subtracts one calendar month from the previous day', () => {
  assert.deepEqual(cutoffs('2026-12-16'), {
    'previous-day': '2026-12-16T00:00:00+09:00',
    'month-earlier': '2026-11-16T00:00:00+09:00',
  })
  assert.equal(cutoffs('2026-04-01')['month-earlier'], '2026-03-01T00:00:00+09:00')
  assert.equal(cutoffs('2024-03-30')['month-earlier'], '2024-03-01T00:00:00+09:00')
  assert.equal(cutoffs('2026-01-01')['month-earlier'], '2025-12-01T00:00:00+09:00')
  assert.throws(() => cutoffs('2026-02-29'), /Invalid broadcast date/)
})

// Synthetic Git responses, independent of the private diary or a working tree.
function fixture(log, trees, bodies) {
  return (args, input) => {
    if (args[0] === 'log') return Buffer.from(log)
    if (args[0] === 'ls-tree') {
      return Buffer.from(trees[args[2]].map(([blob, path, mode = '100644']) =>
        mode + ' blob ' + blob + '\t' + path + '\0').join(''))
    }
    assert.deepEqual(args, ['cat-file', '--batch'])
    return Buffer.from(input.trim().split('\n').map(blob => {
      const text = bodies[blob]
      return blob + ' blob ' + Buffer.byteLength(text) + '\n' + text + '\n'
    }).join(''))
  }
}

test('selects exact historical trees at both second boundaries and preserves surrounding lines and source', () => {
  const log = [
    'dd 2026-12-15T15:00:00Z',
    'cc 2026-12-15T23:59:59+09:00',
    'bb 2026-11-16T00:00:00+09:00',
    'aa 2026-11-15T14:59:59Z',
  ].join('\n')
  const path = 'live2d-editor/2026/11/2026-11-15-2.md'
  const [recent, older] = snapshots(clips, fixture(log, {
    cc: [
      ['a1', path], ['a2', 'other/2026/11/2026-11-15-2.md'], ['a3', 'other/2026/12/2026-12-16.md'],
      ['a4', '_conventions.md'], ['a5', 'other/2026/11/_map.md'], ['a6', 'other/2026/11/2026-11-31.md'],
      ['a7', 'other/2026/11/2026-11-15.md', '120000'], ['a8', 'other/2026/11/2026-11-15.png'],
    ],
    aa: [['b1', 'other/2026-11-15.md'], ['b2', '2026-10-18T03-27-35.md'], ['b3', 'other/2026-11-16.md']],
  }, { a1: '前\r\n\r\n一節\n後\n', a2: '別の話題', b1: '追記前', b2: '初期の配置' }))
  assert.equal(recent.commit, 'cc')
  assert.equal(recent.unavailable, null)
  assert.deepEqual(recent.documents, [
    { path, date: '2026-11-15', blob: 'a1', text: '前\n\n一節\n後\n' },
    { path: 'other/2026/11/2026-11-15-2.md', date: '2026-11-15', blob: 'a2', text: '別の話題' },
  ])
  assert.equal(older.commit, 'aa')
  assert.deepEqual(older.documents.map(d => d.text), ['追記前', '初期の配置'])
})

test('reports unavailable versions without falling back to a newer tree or an index', () => {
  const [recent, older] = snapshots(clips, fixture('aa 2026-12-01T00:00:00+09:00', { aa: [['a1', '_map.md']] }))
  assert.equal(recent.unavailable, 'no-dated-documents')
  assert.equal(older.unavailable, 'no-prior-commit')
  assert.equal(older.commit, null)
  assert.deepEqual(older.documents, [])
})

test('refuses an ambiguous clock reversal or a missing blob', () => {
  const log = 'ab 2026-12-01T00:00:00Z\naa 2026-12-02T00:00:00Z'
  assert.throws(() => snapshots(clips, fixture(log)), /chronology/)
  const git = fixture('ab 2026-12-01T00:00:00Z', { ab: [['a1', 'demo/2026-12-01.md']] })
  assert.throws(() => snapshots(clips, args => args[0] === 'cat-file' ? Buffer.from('a1 missing\n') : git(args)), /Invalid diary blob/)
})
