import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { loadPair } from '../matching/load.mjs'
import { comparePair, DEFAULTS, SCALES } from './replay.mjs'

const json = async path => JSON.parse(await readFile(new URL('../' + path, import.meta.url), 'utf8'))
const clips = await json('stimuli/clips.json')
const aggregate = new Map()
const byClip = []
let runs = 0
let observations = 0

async function index(clipId, snapshot) {
  const data = await json('tmp/memory/' + clipId + '/' + snapshot + '-experiences.json')
  assert.equal(data.clipId, clipId)
  assert.equal(data.snapshot, snapshot)
  const passages = new Map(data.experiences.map(c => [c.id, c]))
  assert.equal(passages.size, data.experiences.length)
  return { commit: data.commit, passages }
}

function check(run, source, rows) {
  assert.equal(run.commit, source.commit)
  assert.equal(run.events.length, rows.length)
  let previous = null
  for (const [i, event] of run.events.entries()) {
    const { timeMs, contributors, skipped, score, accepted, reason } = event
    assert.equal(timeMs, rows[i].timeMs)
    assert.equal(event.sinceAcceptedMs, previous == null ? null : timeMs - previous)
    const ranked = [...contributors, ...skipped]
    const original = new Map(rows[i].candidates.map(c => [c.id, c]))
    assert.equal(ranked.length, original.size)
    assert.equal(new Set(contributors.map(c => c.experienceId)).size, contributors.length)
    for (const candidate of ranked) {
      const entry = source.passages.get(candidate.id)
      assert.equal(entry.grain, event.grain)
      assert.equal(entry.experienceId, candidate.experienceId)
      assert.equal(candidate.standardScore, original.get(candidate.id).score)
      assert.ok(entry.excerpt && entry.text.includes(entry.excerpt))
    }
    assert.ok(Math.abs(contributors.reduce((s, c) => s + c.contribution, 0) - score) < 1e-12)
    assert.ok(score >= 0 && score <= 1)
    assert.equal(accepted, score > 0 && score >= run.settings.threshold &&
      (previous === null || timeMs - previous >= run.settings.minIntervalMs))
    if (!ranked.length) assert.equal(reason, 'no-candidates')
    else if (event.zeroVariance) assert.equal(reason, 'zero-variance')
    if (accepted) previous = timeMs
  }
}

function record(pair, result, variant, showClip = false) {
  const { earlier, recent, comparison, totals } = result
  const { basis, method, grain } = pair
  const key = [method, grain, basis, variant].join('/')
  const counts = {
    observed: comparison.length, old: earlier.summary.accepted, recent: recent.summary.accepted,
    ...totals, same: comparison.filter(c => c.sameExperience).length,
    oldDense: earlier.summary.gapsUnder10s, recentDense: recent.summary.gapsUnder10s,
    oldHab: earlier.summary.reasons.habituation ?? 0, recentHab: recent.summary.reasons.habituation ?? 0,
  }
  const sum = aggregate.get(key) ?? {}
  for (const [field, n] of Object.entries(counts)) sum[field] = (sum[field] ?? 0) + n
  aggregate.set(key, sum)
  if (showClip) byClip.push({
    clip: earlier.clipId, ...counts, oldMin: earlier.summary.minGapMs, recentMin: recent.summary.minGapMs,
    oldPeak: earlier.summary.peak30s, recentPeak: recent.summary.peak30s,
  })
}

for (const { clipId } of clips) {
  const old = await index(clipId, 'month-earlier')
  const current = await index(clipId, 'previous-day')
  for (const method of Object.keys(SCALES)) {
    for (const grain of ['moment', 'sequence', 'episode']) {
      for (const basis of ['month-earlier', 'snapshot']) {
        const pair = await loadPair(clipId, method, grain, basis)
        const primary = grain === 'moment' && basis === 'month-earlier'
        for (const mode of ['strongest', 'overlap']) {
          const result = comparePair(pair, { mode })
          check(result.earlier, old, pair.earlier.rows)
          check(result.recent, current, pair.recent.rows)
          runs++
          observations += result.comparison.length * 2
          record(pair, result, mode, primary && method === 'semantic' && mode === DEFAULTS.mode)
        }
        if (primary && (method === 'semantic' || method === 'visual')) {
          for (const [variant, options] of Object.entries({
            sensitive: { sensitivity: 0.5 }, noGap: { minIntervalMs: 0 },
            noHabituation: { habituation: 0 }, fastRecovery: { halfLifeMs: 5000 },
          })) record(pair, comparePair(pair, options), variant)
        }
      }
    }
  }
}
console.log({ runs, observations })
console.table(byClip)
console.table(Object.fromEntries(aggregate))
