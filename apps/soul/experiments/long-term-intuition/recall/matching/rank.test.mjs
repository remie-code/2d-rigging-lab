import { test } from 'node:test'
import assert from 'node:assert/strict'
import { match, keys, contexts, pastKeys, standardize } from './rank.mjs'
import { summarize } from './summary.mjs'

const values = (arr, fn) => Object.fromEntries(arr.map(k => [k, fn(k)]))
function fixture(n = 40) {
  const base = { schemaVersion: 1, clipId: 'test', version: 'x' }
  const experiences = Array.from({ length: n }, (_, i) => ({
    experienceId: String(i), sources: [{ path: 'diary' }], ...values(pastKeys, () => ['cue']),
  }))
  const past = { ...base, experiences }
  const present = { ...base, points: [] }
  const embedding = { ...base, experienceIds: experiences.map(e => e.experienceId), points: [] }
  for (const t of [2000, 4000, 16000]) {
    const point = { pointId: 'test:' + t, availableMs: t }
    const inputs = values(contexts, () => ({ events: [{ speaker: 'you', text: 'same', availableMs: t }] }))
    inputs.IV.events.push({ speaker: 'screen', availableMs: t, fromMs: t - 1000, endMs: t, change: 0.5 })
    present.points.push({ ...point, inputs })
    const semantic = values(['I', 'II', 'III'], () => values(pastKeys, k =>
      experiences.map((_, i) => ({ index: 0, raw: i === (k === 'C' ? 1 : 0) ? 0.9 : i === 2 ? 0.8 : 0.1 }))))
    const visual = experiences.map((_, i) => ({ index: 0, before: 0, after: i === 3 ? 0.8 : 0 }))
    embedding.points.push({ ...point, semantic, visual, change: 0.5 })
  }
  return { past, present, embedding }
}
const run = f => match(f.past, f.present, f.embedding)
const head = f => run(f).points[0].conditions

test('constant decimals, scale and ties', () => {
  assert.equal(standardize(Array(1202).fill(0.1)).stats.sd, 0)
  const rows = head(fixture(1))
  for (const k of keys) {
    assert.equal(rows[k].event.reason, 'zero-variance')
    assert.equal(rows[k].candidates[0].score, 0)
  }
})

test('20 conditions keep 30 unique candidates and full-pool ranks in BCE union', () => {
  const f = fixture()
  const p = f.embedding.points[0]
  p.semantic.I.C[39].raw = 1
  const result = run(f)
  assert.equal(result.settings.scale, 4)
  const { conditions, bce } = result.points[0]
  assert.equal(Object.keys(conditions).length, 20)
  for (const k of keys) assert.equal(new Set(conditions[k].candidates.map(x => x.experienceId)).size, 30)
  const last = bce.I.find(x => x.experienceId === '39')
  assert.equal(last.B.rank, 40)
  assert.equal(last.C.rank, 1)
  assert.equal(last.membership, 'C')
  assert.equal(last.E.raw, null)
})

test('E standardizes mean of B and C z before adding one image delta, reversing frames reverses delta', () => {
  const f = fixture()
  const rows = head(f)
  const e = rows['E-IV'].candidates.find(x => x.experienceId === '3')
  assert.equal(e.meanBC, (e.semantic.B.z + e.semantic.C.z) / 2)
  const before = rows['E-III'].candidates.find(x => x.experienceId === '3')
  assert.equal(e.score, before.score + e.visual.z * 0.5)
  assert.ok(Math.abs(e.visual.z - Math.sqrt(39)) < 1e-10)
  assert.equal(rows['E-III'].candidates[0].experienceId, '2')
  const v = f.embedding.points[0].visual[3]
  ;[v.before, v.after] = [v.after, v.before]
  const reversed = head(f)['E-IV'].candidates
  assert.ok(!reversed.some(x => x.experienceId === '3'))
})

test('missing pair, no change and constant delta leave III scores unchanged', () => {
  for (const reason of ['no-pair', 'no-change', 'zero-variance']) {
    const f = fixture()
    const p = f.embedding.points[0], screen = f.present.points[0].inputs.IV.events[1]
    if (reason === 'no-pair') {
      p.visual = screen.change = p.change = null
      screen.missing = true
    } else if (reason === 'no-change') screen.change = p.change = 0
    else p.visual[3].after = 0
    const rows = head(f)
    assert.equal(rows['E-IV'].stats.visual.reason, reason)
    assert.deepEqual(rows['E-IV'].candidates.map(x => x.score), rows['E-III'].candidates.map(x => x.score))
  }
})

test('duplicate experiences, invalid cue index and future frame are rejected', () => {
  const f = fixture()
  f.past.experiences.push(f.past.experiences[0])
  assert.throws(() => run(f), /duplicate experience/)
  f.past.experiences.pop()
  f.embedding.points[0].semantic.I.A[0].index++
  assert.throws(() => run(f))
  f.embedding.points[0].semantic.I.A[0].index--
  f.present.points[0].inputs.IV.events[1].endMs++
  assert.throws(() => run(f))
})

test('future changes do not affect earlier conditions or exposure histories', () => {
  const f = fixture(100)
  const result = run(f)
  f.embedding.points.at(-1).semantic.I.A[0].raw = -1
  f.present.points.at(-1).inputs.I.events[0].text = 'new'
  assert.deepEqual(run(f).points.slice(0, 2), result.points.slice(0, 2))
  const rows = result.points.map(p => p.conditions['A-I'].event)
  assert.ok(rows[0].accepted)
  assert.equal(rows[1].contributors[0].lastExposureMs, 2000)
  assert.ok(!rows[1].accepted)
  assert.equal(rows[2].contributors[0].lastExposureMs, 2000)
  assert.deepEqual(rows, result.points.map(p => p.conditions['A-II'].event))
})

test('summary counts E retained, dropped, skipped events and shared diaries only once', () => {
  const f = fixture()
  const sources = { sourceIndices: values(f.embedding.experienceIds, () => values(pastKeys, () => [0])) }
  const s = summarize([{ result: run(f), past: f.past, sources }])
  assert.equal(s.conditions['E-IV'].topDiaries.diary, 3)
  assert.equal(s.soul.A.absent.topChanged, 0)
  const { B, C, both, dropped } = s.bce.I
  assert.equal(B + C + both - dropped + s.bce.I.neither, 15)
  assert.equal(Object.values(s.conditions['E-I'].reasons).reduce((a, b) => a + b), 3)
})
