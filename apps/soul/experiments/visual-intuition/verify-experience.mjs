// Read the saved five-minute inputs only. No new decoding or analysis writes.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { datasetRoot } from './dataset.mjs'
import { sources } from './sources.mjs'
import { buildExperiences, experienceConfig } from './experience.mjs'

function clock(ms) {
  const d = new Date(ms)
  return d.toISOString().slice(11, 21)
}

for (const [name, source] of Object.entries(sources)) {
  const dir = join(datasetRoot(), name)
  const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'))
  const analysis = JSON.parse(await readFile(join(dir, 'analysis.json'), 'utf8'))
  assert.equal(manifest.id, source.id)
  assert.equal(manifest.startMs, source.start * 1000)
  assert.equal(manifest.durationMs, 300000)
  assert.equal(analysis.frames.length, 3000)
  const run = buildExperiences(analysis)
  assert.deepEqual(run.events, analysis.events)
  const assigned = run.experiences.flatMap(x => x.events).concat(run.pending?.events ?? [])
  assert.deepEqual(assigned, run.events)
  for (const x of run.experiences) {
    assert.equal(x.confirmedTick, x.startTick + 20)
    assert.ok(x.events.every(e => e.tick >= x.startTick && e.tick < x.endTick))
    assert.ok(x.matches.length <= experienceConfig.maxMatches)
    for (const [rank, match] of x.matches.entries()) {
      assert.ok(match.similarity > 0 && match.similarity <= 1)
      assert.ok(run.experiences[match.index].confirmedTick <= x.startTick)
      if (rank) assert.ok(x.matches[rank - 1].similarity >= match.similarity)
    }
  }
  console.log(name, 'source events, boundaries, ownership and past-only ranks verified')
  if (name !== 'elden') continue
  const t = tick => clock(manifest.startMs + manifest.stepMs * tick)
  const x = run.experiences.find(x => x.startTick <= 285 && 287 < x.endTick)
  assert.ok(x, 'Both observations belong in the same interval of the saved Elden Ring run')
  const before = buildExperiences(analysis, run.threshold, { untilTick: x.endTick - 1 })
  const at = buildExperiences(analysis, run.threshold, { untilTick: x.endTick })
  assert.equal(before.pending?.startTick, x.startTick)
  assert.deepEqual(at.experiences.at(-1), x)
  console.log('example', {
    threshold: run.threshold, start: t(x.startTick), confirmed: t(x.confirmedTick), members: x.events.length,
    nearbyTicks: x.events.filter(e => e.tick >= 285 && e.tick <= 287).map(e => e.tick),
    peak: { ...x.peak, time: t(x.peak.tick) },
    past: x.matches.map(m => ({ start: t(m.startTick), similarity: m.similarity })),
  })
}
