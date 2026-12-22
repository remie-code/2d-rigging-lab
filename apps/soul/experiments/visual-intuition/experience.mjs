import { selectEvents } from './detector.mjs'
import { observation } from './sources.mjs'

export const experienceConfig = Object.freeze({
  stepMs: 100, beforeTicks: 10, windowTicks: 20, maxMatches: 5, similarityThreshold: 0.5,
})
const { beforeTicks, windowTicks, maxMatches } = experienceConfig
const cells = observation.columns * observation.rows

// Fixed tick and cell offsets, including the sub-threshold part of the map.
// Masked cells are left at zero, so their absence never rewards a match.
export function heatmapFeature(analysis, startTick) {
  const first = startTick - beforeTicks
  if (first < 0 || startTick + windowTicks > analysis.frames.length) return null
  const values = new Float32Array((beforeTicks + windowTicks) * cells)
  let mass = 0
  for (let tick = first; tick < startTick + windowTicks; tick++) {
    const { scores, status } = analysis.frames[tick]
    if (status !== 'ready') return null
    const offset = (tick - first) * cells
    values.set(scores, offset)
    for (const cell of analysis.masked) values[offset + cell] = 0
    for (let i = offset; i < offset + cells; i++) mass += Math.abs(values[i])
  }
  return { values, mass }
}

// Weighted Sørensen–Dice overlap, with separate positive and negative channels.
export function similarity(a, b) {
  if (!a || !b || !a.mass || !b.mass) return 0
  let shared = 0
  for (let i = 0; i < a.values.length; i++) {
    const x = a.values[i], y = b.values[i]
    if (x * y > 0) shared += Math.min(Math.abs(x), Math.abs(y))
  }
  return 2 * shared / (a.mass + b.mass)
}

function lookup(feature, history) {
  const hits = []
  for (const previous of history) {
    const score = similarity(feature, previous.feature)
    if (score > 0) hits.push({ index: previous.index, startTick: previous.startTick, similarity: score })
  }
  hits.sort((a, b) => b.similarity - a.similarity || a.startTick - b.startTick)
  return hits.slice(0, maxMatches)
}

function stronger(best, next) {
  const diff = Math.abs(next.score) - Math.abs(best.score)
  return diff > 0 || (diff === 0 && next.tick === best.tick && next.cell < best.cell) ? next : best
}

// untilTick is an exclusive time boundary: at 2.0 s, ticks 0..19 are available.
// The final incomplete group is returned separately and has no decision yet.
export function buildExperiences(analysis, threshold = analysis.config.threshold, options = {}) {
  const { untilTick = analysis.frames.length, onLookup } = options
  if (analysis.config.stepMs !== experienceConfig.stepMs || !Number.isInteger(untilTick) ||
      untilTick < 0 || untilTick > analysis.frames.length) throw new Error('Expected a valid 10 Hz prefix')
  const prefix = { ...analysis, frames: analysis.frames.slice(0, untilTick) }
  const events = selectEvents(prefix, threshold)
  const experiences = [], history = []
  let pending = null
  let i = 0
  while (i < events.length) {
    const startTick = events[i].tick
    const endTick = startTick + windowTicks
    const first = i
    while (i < events.length && events[i].tick < endTick) i++
    const members = events.slice(first, i)
    if (endTick > untilTick) {
      pending = { startTick, endTick, events: members }
      break
    }
    const index = experiences.length
    const peak = members.reduce(stronger)
    const feature = heatmapFeature(prefix, startTick)
    const item = {
      index, startTick, endTick, confirmedTick: endTick, events: members, peak,
      strength: Math.abs(peak.score), comparable: feature !== null, matches: [],
    }
    if (feature) {
      const before = onLookup ? performance.now() : 0
      item.matches = lookup(feature, history)
      if (onLookup) onLookup({
        index, startTick, confirmedTick: endTick, durationMs: performance.now() - before,
        historyCount: history.length, featureBytes: feature.values.byteLength,
      })
      history.push({ index, startTick, feature })
    }
    experiences.push(item)
  }
  return { threshold, events, experiences, pending }
}
