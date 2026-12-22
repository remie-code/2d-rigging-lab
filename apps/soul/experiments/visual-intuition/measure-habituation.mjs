// Replay the same saved frame scores, without decoding or writing recordings.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { datasetRoot } from './dataset.mjs'
import { sources } from './sources.mjs'
import { buildExperiences, heatmapFeature, similarity } from './experience.mjs'
import { applyHabituation } from './habituation.mjs'

const thresholds = [1, 3, 10, 16]
const boundaries = [0.5, 0.2]
const periods = ['first', 'second', 'all']
const split = 1500
const rounded = x => Number(x.toFixed(4))

export function lookupStats(samples) {
  const durations = samples.map(s => s.durationMs).sort((a, b) => a - b)
  const n = durations.length
  return {
    n,
    historyAtLastLookup: samples.at(-1)?.historyCount ?? null,
    bytesAdded: samples.reduce((sum, s) => sum + s.featureBytes, 0),
    meanMs: n ? rounded(durations.reduce((a, b) => a + b, 0) / n) : null,
    p95Ms: n ? rounded(durations[Math.ceil(n * 0.95) - 1]) : null,
  }
}

// Tick t is available at the start of its 100 ms interval. A decision at
// exactly 150 s uses only the 1,500 frames already supplied to the detector.
export function periodStats(result, samples, period) {
  assert.ok(periods.includes(period))
  const includes = end => period === 'all' || (period === 'first' ? end <= split : end > split)
  const minutes = period === 'all' ? 5 : 2.5
  const decisions = result.experiences.filter(x => includes(x.confirmedTick))
  const counts = {
    raw: result.events.filter(e => includes(e.tick + 1)).length,
    confirmed: decisions.length,
    retained: decisions.filter(x => x.retained).length,
  }
  return {
    counts,
    rates: Object.fromEntries(Object.entries(counts).map(([key, count]) => [key, count / minutes])),
    incomparable: decisions.filter(x => !x.comparable).length,
    matched: decisions.filter(x => x.matchedIndex !== null).length,
    lookups: lookupStats(samples.filter(s => includes(s.confirmedTick))),
  }
}

function trace(x, items) {
  return {
    index: x.index, startTick: x.startTick, peakTick: x.peak.tick, cell: x.peak.cell,
    matchedTick: items[x.matchedIndex]?.startTick ?? null, best: x.matches[0]?.similarity ?? null,
    groupTick: items[x.groupIndex].startTick, count: x.count, strength: x.strength,
    adjustedStrength: x.adjustedStrength, retained: x.retained,
  }
}

export function measure(analysis, threshold) {
  assert.equal(analysis.frames.length, 3000)
  const samples = []
  const start = performance.now()
  const built = buildExperiences(analysis, threshold, { onLookup: s => samples.push(s) })
  const buildMs = performance.now() - start
  if (threshold === analysis.config.threshold) assert.deepEqual(built.events, analysis.events)
  const conditions = []
  for (const boundary of boundaries) {
    for (const coefficient of [0.7, 1]) {
      const before = performance.now()
      const result = applyHabituation(built, boundary, coefficient)
      const classifyMs = performance.now() - before
      if (coefficient === 1) assert.ok(result.experiences.every(x => x.retained))
      const byPeriod = Object.fromEntries(periods.map(p => [p, periodStats(result, samples, p)]))
      for (const metric of ['raw', 'confirmed', 'retained']) {
        assert.equal(byPeriod.all.counts[metric], byPeriod.first.counts[metric] + byPeriod.second.counts[metric])
      }
      assert.equal(byPeriod.all.counts.confirmed - byPeriod.all.incomparable, samples.length)
      conditions.push({
        boundary, coefficient, byPeriod, classifyMs: rounded(classifyMs), fullMs: rounded(buildMs + classifyMs),
        // Trace the common initial detection threshold for video inspection.
        trace: threshold === 3 && coefficient === 0.7
          ? result.experiences.map(x => trace(x, result.experiences)) : undefined,
      })
    }
  }
  return {
    threshold, buildMs: rounded(buildMs), conditions,
    pending: built.pending && { startTick: built.pending.startTick, raw: built.pending.events.length },
    acrossBoundary: built.experiences.filter(x => x.startTick < split && x.confirmedTick > split).map(x => x.startTick),
  }
}

export async function measureAll() {
  const rows = []
  for (const [name, source] of Object.entries(sources)) {
    const dir = join(datasetRoot(), name)
    const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'))
    assert.equal(manifest.id, source.id)
    assert.equal(manifest.durationMs, 300000)
    assert.equal(manifest.startMs, source.start * 1000)
    const analysis = JSON.parse(await readFile(join(dir, 'analysis.json'), 'utf8'))
    for (const threshold of thresholds) rows.push({ name, ...measure(analysis, threshold) })
  }
  return rows
}

// Retrospective comparisons are kept separate from causal classification and
// timing. The top five alone cannot tell us how close every pair was.
export function inspectGroup(analysis, boundary, targetTick) {
  const { experiences } = applyHabituation(buildExperiences(analysis, 3), boundary, 0.7)
  const target = experiences.find(x => x.startTick === targetTick)
  assert.ok(target?.comparable, 'Expected a comparable experience at the specified tick')
  const first = heatmapFeature(analysis, experiences[target.groupIndex].startTick)
  const last = heatmapFeature(analysis, targetTick)
  return experiences.filter(x => x.groupIndex === target.groupIndex && x.index <= target.index)
    .map(x => {
      const current = heatmapFeature(analysis, x.startTick)
      return { ...trace(x, experiences), toFirst: similarity(first, current), toTarget: similarity(last, current) }
    })
}

async function inspectExamples() {
  const examples = []
  for (const [name, boundary, targetTick] of [['elden', 0.2, 280], ['arknights', 0.5, 2839]]) {
    const analysis = JSON.parse(await readFile(join(datasetRoot(), name, 'analysis.json'), 'utf8'))
    examples.push({ name, boundary, targetTick, group: inspectGroup(analysis, boundary, targetTick) })
  }
  return examples
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(process.argv[2] === '--pairs' ? await inspectExamples() : await measureAll(), null, 2))
}
