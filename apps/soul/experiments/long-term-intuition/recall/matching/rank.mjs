import assert from 'node:assert/strict'
import { replay, SCALES } from '../../engine/replay.mjs'

export const pastKeys = ['A', 'B', 'C', 'D']
export const methods = [...pastKeys, 'E']
export const contexts = ['I', 'II', 'III', 'IV']
export const keys = contexts.flatMap(c => methods.map(m => m + '-' + c))
const object = (list, value) => Object.fromEntries(list.map((k, i) => [k, value(k, i)]))
const cos = n => Number.isFinite(n) && Math.abs(n) <= 1.00001
const indexOK = (i, values) => Number.isInteger(i) && i >= 0 && i < values.length

export function standardize(values) {
  // Center on one observation before summing. Constant decimal inputs must
  // produce exactly zero variance even when the decimal is inexact in binary.
  const mean = values[0] + values.reduce((s, x) => s + (x - values[0]), 0) / values.length
  const sd = Math.sqrt(values.reduce((s, x) => s + (x - mean) ** 2, 0) / values.length)
  return { stats: { mean, sd }, z: values.map(x => sd ? (x - mean) / sd : 0) }
}

function visualPart(point, screen, experiences) {
  const { change, visual } = point
  if (screen.missing) {
    assert.ok(change === null && visual === null)
    return { stats: { reason: 'no-pair', weight: 0 }, rows: null }
  }
  const { fromMs, endMs } = screen
  assert.ok(Number.isFinite(change) && change >= 0 && change <= 2 &&
    Math.abs(change - screen.change) < 1e-7 && fromMs >= 0 &&
    endMs - fromMs === 1000 && endMs <= point.availableMs && fromMs > point.availableMs - 30000)
  assert.equal(visual.length, experiences.length)
  const ds = visual.map(({ before, after, index }, i) => {
    assert.ok(cos(before) && cos(after) && indexOK(index, experiences[i].A))
    return after - before
  })
  const { stats, z } = standardize(ds)
  const weight = Math.min(1, change)
  const reason = !weight ? 'no-change' : !stats.sd ? 'zero-variance' : 'applied'
  const rows = visual.map((v, i) => ({ ...v, fromMs, endMs, delta: ds[i], weight,
    z: z[i], contribution: weight * z[i] }))
  return { stats: { ...stats, reason, weight }, rows }
}

function conversation(parts, experiences) {
  const columns = object(pastKeys, k => {
    assert.equal(parts[k].length, experiences.length)
    return standardize(parts[k].map(({ raw, index }, i) => {
      assert.ok(cos(raw) && indexOK(index, experiences[i][k]))
      return raw
    }))
  })
  const means = experiences.map((_, i) => (columns.B.z[i] + columns.C.z[i]) / 2)
  columns.E = standardize(means)
  return { columns, means, parts }
}

function ranking(experiences, k, { columns, means, parts }, visual) {
  const fields = k === 'E' ? ['B', 'C'] : [k]
  const ordered = experiences.map(({ experienceId }, i) => ({
    experienceId, i, score: columns[k].z[i] + (visual?.rows?.[i].contribution ?? 0),
  })).sort((a, b) => b.score - a.score || a.i - b.i)
  const ranks = new Map(ordered.map((v, i) => [v.experienceId, i + 1]))
  const candidate = rank => {
    const { experienceId, i, score } = ordered[rank - 1]
    const semantic = object(fields, f => ({ ...parts[f][i], z: columns[f].z[i] }))
    return { experienceId, rank, score, semantic, conversationZ: columns[k].z[i],
      ...(k === 'E' && { meanBC: means[i] }), visual: visual?.rows?.[i] ?? null }
  }
  const stats = { semantic: object(k === 'E' ? [...fields, 'E'] : fields, f => columns[f].stats),
    visual: visual?.stats ?? null, zeroVariance: ordered[0].score === ordered.at(-1).score }
  return {
    stats, candidates: ordered.slice(0, 30).map((_, i) => candidate(i + 1)),
    lookup: id => candidate(ranks.get(id)),
  }
}

function traceBCE(rows) {
  const names = ['B', 'C', 'E']
  const ids = new Set(names.flatMap(k => rows[k].candidates.slice(0, 5).map(c => c.experienceId)))
  return Array.from(ids, experienceId => {
    const ranks = object(names, k => {
      const { rank, score, semantic } = rows[k].lookup(experienceId)
      return { rank, score, raw: semantic[k]?.raw ?? null }
    })
    const b = ranks.B.rank <= 5, c = ranks.C.rank <= 5
    const membership = b ? c ? 'both' : 'B' : c ? 'C' : 'neither'
    return { experienceId, ...ranks, membership, inE: ranks.E.rank <= 5 }
  })
}

function matchPoint(point, current, experiences) {
  const { pointId, availableMs, semantic } = point
  const { inputs } = current
  assert.ok(current.pointId === pointId && current.availableMs === availableMs)
  for (const c of contexts) assert.ok(inputs[c].events.every(e => e.availableMs <= availableMs))
  const screen = inputs.IV.events.filter(e => e.speaker === 'screen')
  assert.equal(screen.length, 1)
  const visual = visualPart(point, screen[0], experiences)
  const hasSoul = inputs.III.events.some(e => e.speaker === 'soul')
  const conditions = {}, bce = {}
  for (const c of contexts) {
    const data = conversation(semantic[c === 'IV' ? 'III' : c], experiences)
    const rows = object(methods, k => ranking(experiences, k, data, c === 'IV' ? visual : null))
    bce[c] = traceBCE(rows)
    for (const k of methods) {
      const { stats, candidates } = rows[k]
      conditions[k + '-' + c] = { stats, candidates }
    }
  }
  return { pointId, availableMs, hasSoul, conditions, bce }
}

export function match(past, present, embedding) {
  const { clipId, version, experienceIds } = embedding
  assert.ok([past, present, embedding].every(d => d.schemaVersion === 1 && d.clipId === clipId))
  assert.equal(version, past.version)
  const ids = new Set(past.experiences.map(e => e.experienceId))
  assert.equal(ids.size, past.experiences.length, 'duplicate experience')
  const experiences = past.experiences.filter(e => pastKeys.every(k => e[k].length))
  assert.ok(experiences.length > 0 && experiences.length === experienceIds.length)
  assert.ok(experiences.every((e, i) => e.experienceId === experienceIds[i] && e.A.length === e.sources.length))
  const excluded = past.experiences.filter(e => pastKeys.some(k => !e[k].length))
    .map(({ experienceId, missing }) => ({ experienceId, missing }))
  assert.equal(embedding.points.length, present.points.length)
  const points = embedding.points.map((p, i) => matchPoint(p, present.points[i], experiences))
  // Identical stimulus keys and settings across all conditions. Only the
  // current broadcaster utterance is common to all four representations.
  const seen = new Map()
  const speechKeys = present.points.map(({ inputs }, i) => {
    const text = inputs.I.events[0].text.normalize('NFKC')
    if (!seen.has(text)) seen.set(text, i)
    return seen.get(text)
  })
  const summary = {}
  let settings
  for (const key of keys) {
    const rows = points.map(({ availableMs, conditions }, i) => ({
      timeMs: availableMs, method: 'semantic', grain: 'sequence',
      frameMs: null, frameKey: null, speechKey: speechKeys[i], speechIndex: i,
      zeroVariance: conditions[key].stats.zeroVariance,
      candidates: conditions[key].candidates.map(({ experienceId, rank, score }) =>
        ({ id: experienceId, experienceId, rank, score })),
    }))
    const run = replay(rows)
    settings = run.settings
    summary[key] = run.summary
    run.events.forEach((event, i) => { points[i].conditions[key].event = event })
  }
  return { schemaVersion: 1, clipId, version, hashes: embedding.hashes, count: experiences.length,
    excluded, settings: { ...settings, scale: SCALES.semantic }, points, summary }
}
