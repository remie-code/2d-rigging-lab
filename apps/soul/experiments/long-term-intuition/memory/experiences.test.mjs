import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildExperiences } from './experiences.mjs'

const source = {
  clipId: 'test', snapshot: 'previous-day', commit: 'aa', committedAt: '2026-11-15T23:59:59+09:00',
  cutoffExclusive: '2026-11-16T00:00:00+09:00', unavailable: null,
}
const document = {
  path: 'one/2026/11/2026-11-01.md', date: '2026-11-01', blob: 'bb',
  text: '# 題名\n\n  「来た！　次は？」と聞いた。待った。\n\n勝った。笑った。\n## 次へ\n待った。\n',
}
const candidates = (documents, notes) => buildExperiences({ ...source, documents }, notes).experiences

test('three widths lead back to the same event without crossing a heading', () => {
  const all = candidates([document], [{
    path: document.path, blob: document.blob,
    ranges: [{ line: 3, through: 5, group: 'a', kind: 'event', focus: [5, 1] }],
  }])
  const event = all.filter(e => e.experienceId === 'annotated-a')
  assert.deepEqual(event.map(e => e.grain), ['episode', 'sequence', 'moment', 'moment', 'sequence', 'moment', 'moment'])
  assert.equal(event[0].excerpt, '勝った。笑った。')
  assert.equal(event[2].text, '「来た！　次は？」と聞いた。')
  assert.equal(event[0].startLine, 3)
  assert.equal(event[0].endLine, 5)
  assert.equal(all.at(-1).kind, 'unknown')
  assert.notEqual(all.at(-1).experienceId, event[3].experienceId)
  for (const e of all) {
    assert.equal(document.text.slice(e.startOffset, e.endOffset), e.text)
    assert.equal(document.text.slice(e.excerptStart, e.excerptEnd), e.excerpt)
    assert.ok(!e.text.includes('#'))
  }
})

test('a retelling shares a group with the original, leaving other sentences and imaginations separate', () => {
  const later = { ...document, path: 'two/2026/11/2026-11-02.md', blob: 'cc', date: '2026-11-02',
    text: '前に勝った話をした。別の試合を想像した。帰った。' }
  const notes = [
    { path: document.path, blob: document.blob, ranges: [{ line: 5, group: 'a', kind: 'event' }] },
    { path: later.path, blob: later.blob, ranges: [
      { line: 1, last: 1, group: 'a', kind: 'retelling' },
      { line: 1, first: 2, last: 2, group: 'b', kind: 'imagined' },
    ] },
  ]
  const all = candidates([document, later], notes)
  assert.deepEqual(all.filter(e => e.path === later.path).map(e => e.kind), ['retelling', 'imagined', 'unknown'])
  assert.equal(all.find(e => e.kind === 'event').experienceId, all.find(e => e.kind === 'retelling').experienceId)
  assert.ok(candidates([{ ...later, blob: 'dd' }], notes).every(e => e.kind === 'unknown'))
  assert.deepEqual(candidates([document], notes), all.filter(e => e.path === document.path))
})

test('unreviewed runs group at most three lines, keeping equal phrases in different runs distinct', () => {
  const all = candidates([{ ...document, text: '同じ。\n同じ。\n同じ。\n同じ。' }])
  assert.equal(new Set(all.map(e => e.id)).size, 5)
  assert.equal(new Set(all.map(e => e.experienceId)).size, 2)
  assert.ok(all.every(e => e.groupBasis === 'proximity'))
  assert.equal(all[0].endLine, 3)
})

test('identical spans keep their IDs across snapshots, with contiguous excerpts at most 140 code points', () => {
  const doc = { ...document, text: '🌙'.repeat(141) + '。' }
  const [e] = candidates([doc])
  const other = buildExperiences({ ...source, clipId: 'other', snapshot: 'month-earlier', commit: 'cc',
    documents: [{ ...doc, blob: 'ee', text: doc.text + '\n続き。' }] })
  assert.equal(other.experiences.find(c => c.grain === 'moment').id, e.id)
  assert.equal(e.excerpt, '🌙'.repeat(140))
  assert.equal(e.excerptEnd, 280)
})

test('future or mismatched sources fail closed and missing snapshots yield no candidates', () => {
  assert.throws(() => candidates([{ ...document, date: '2026-11-16' }]), /cutoff/)
  assert.throws(() => buildExperiences({ ...source, committedAt: source.cutoffExclusive, documents: [document] }), /cutoff/)
  const missing = buildExperiences({ ...source, commit: null, unavailable: 'no-prior-commit', documents: [] })
  assert.deepEqual(missing.experiences, [])
  assert.equal(missing.unavailable, 'no-prior-commit')
})
