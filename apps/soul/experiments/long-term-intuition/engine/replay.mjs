import { contributions } from '../memory/contributions.mjs'

export const SCALES = Object.freeze({ semantic: 4, lexical: 12, visual: 4, combined: 2.5 })
export const DEFAULTS = Object.freeze({
  mode: 'overlap', limit: 3, sensitivity: 0.4, minIntervalMs: 10_000,
  habituation: 0.75, halfLifeMs: 30_000,
})

function settingsFor(options) {
  const settings = { ...DEFAULTS, ...options }
  const { sensitivity, minIntervalMs, habituation, halfLifeMs } = settings
  for (const value of [sensitivity, habituation]) {
    if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError('Expected a fraction')
  }
  if (!Number.isSafeInteger(minIntervalMs) || minIntervalMs < 0 ||
      !Number.isSafeInteger(halfLifeMs) || halfLifeMs <= 0) throw new RangeError('Invalid duration')
  contributions([], settings) // Validate mode and limit even for an empty recording.
  return { ...settings, threshold: 1 - sensitivity }
}

export function strength(method, z) {
  if (!Object.hasOwn(SCALES, method) || !Number.isFinite(z)) throw new TypeError('Invalid matching score')
  return z <= 0 ? 0 : 1 / (1 + (SCALES[method] / z) ** 4)
}

function checkStimulus(row, first, previousTime) {
  const { method, grain, timeMs, speechIndex, speechKey, frameMs, frameKey } = row
  const index = x => Number.isSafeInteger(x) && x >= 0
  const validKey = (key, position) => index(key) && index(position) && key <= position
  const hasFrame = method === 'combined' || method === 'visual'
  if (!Object.hasOwn(SCALES, method) || method !== first.method || grain !== first.grain ||
      !index(timeMs) || timeMs < previousTime || typeof row.zeroVariance !== 'boolean' ||
      (hasFrame ? !validKey(frameKey, frameMs) || frameMs > timeMs : frameMs !== null || frameKey !== null) ||
      (method === 'visual' ? speechIndex !== null || speechKey !== null : !validKey(speechKey, speechIndex))) {
    throw new Error('Invalid or out-of-order stimulus')
  }
}

function evaluate(row, settings, history, sinceAcceptedMs) {
  const { timeMs, method, speechKey, frameKey } = row
  const key = JSON.stringify([speechKey, frameKey])
  const previous = history.get(key)
  const adjusted = row.candidates.map(candidate => {
    const standardScore = candidate.score
    const normalized = row.zeroVariance ? 0 : strength(method, standardScore)
    const lastExposureMs = previous?.get(candidate.experienceId) ?? null
    const penalty = lastExposureMs === null ? 0
      : settings.habituation * 2 ** (-(timeMs - lastExposureMs) / settings.halfLifeMs)
    return { ...candidate, standardScore, normalized, lastExposureMs, penalty, score: normalized * (1 - penalty) }
  })
  // The contribution function stably ranks by adjusted score before grouping retellings.
  const result = contributions(adjusted, settings)
  const unadjustedScore = previous && adjusted.some(c => c.penalty > 0)
    ? contributions(adjusted.map(c => ({ ...c, score: c.normalized })), settings).score
    : result.score
  const passes = score => score > 0 && score >= settings.threshold
  let reason
  if (!adjusted.length) reason = 'no-candidates'
  else if (row.zeroVariance) reason = 'zero-variance'
  else if (!passes(unadjustedScore)) reason = 'below-threshold'
  else if (!passes(result.score)) reason = 'habituation'
  else if (sinceAcceptedMs !== null && sinceAcceptedMs < settings.minIntervalMs) reason = 'interval'
  else reason = 'accepted'
  const accepted = reason === 'accepted'
  if (accepted) {
    const exposures = previous ?? new Map()
    for (const c of result.contributors) exposures.set(c.experienceId, timeMs)
    history.set(key, exposures)
  }
  return {
    method, grain: row.grain, timeMs, speechIndex: row.speechIndex, frameMs: row.frameMs, speechKey, frameKey,
    stats: row.stats, earlierStats: row.earlierStats, zeroVariance: row.zeroVariance,
    ...result, unadjustedScore, sinceAcceptedMs, accepted, reason,
  }
}

function summarize(events) {
  const reasons = {}
  const times = []
  let minGapMs = null
  let gapsUnder10s = 0
  let peak30s = 0
  let start = 0
  for (const { timeMs, sinceAcceptedMs, reason, accepted } of events) {
    reasons[reason] = (reasons[reason] ?? 0) + 1
    if (!accepted) continue
    if (sinceAcceptedMs !== null) {
      minGapMs = Math.min(minGapMs ?? Infinity, sinceAcceptedMs)
      if (sinceAcceptedMs < 10_000) gapsUnder10s++
    }
    times.push(timeMs)
    while (timeMs - times[start] >= 30_000) start++
    peak30s = Math.max(peak30s, times.length - start)
  }
  return { observed: events.length, accepted: times.length, reasons, minGapMs, gapsUnder10s, peak30s }
}

// Each run owns its clock and its exposure history. No frame or speech is inferred between observations.
export function replay(rows, options = {}) {
  const settings = settingsFor(options)
  const history = new Map()
  let previousTime = -1
  let lastAccepted = null
  const events = rows.map(row => {
    checkStimulus(row, rows[0], previousTime)
    previousTime = row.timeMs
    const event = evaluate(row, settings, history, lastAccepted === null ? null : row.timeMs - lastAccepted)
    if (event.accepted) lastAccepted = row.timeMs
    return event
  })
  return { settings, events, summary: summarize(events) }
}

export function comparePair(pair, options = {}) {
  const { earlier, recent } = pair
  if (earlier.clipId !== recent.clipId || earlier.snapshot !== 'month-earlier' ||
      recent.snapshot !== 'previous-day' || earlier.rows.length !== recent.rows.length) {
    throw new Error('Mismatched snapshots')
  }
  const run = ({ rows, ...source }) => ({ ...source, ...replay(rows, options) })
  const old = run(earlier)
  const current = run(recent)
  const totals = { both: 0, earlierOnly: 0, recentOnly: 0, neither: 0 }
  const comparison = old.events.map((a, i) => {
    const b = current.events[i]
    for (const field of ['timeMs', 'speechIndex', 'frameMs', 'speechKey', 'frameKey', 'method', 'grain']) {
      if (a[field] !== b[field]) throw new Error('Mismatched stimuli')
    }
    const outcome = a.accepted ? (b.accepted ? 'both' : 'earlierOnly') : (b.accepted ? 'recentOnly' : 'neither')
    totals[outcome]++
    return {
      timeMs: a.timeMs, outcome,
      sameExperience: outcome === 'both' ? a.contributors[0].experienceId === b.contributors[0].experienceId : null,
    }
  })
  return { ...pair, earlier: old, recent: current, comparison, totals }
}
