import { isMasked, observation } from './sources.mjs'

const { width, height, columns, rows } = observation
const count = columns * rows
const side = width / columns
const cells = Array.from({ length: count }, (_, i) => i)

export const config = Object.freeze({
  stepMs: 100, baselineSteps: 30, recentSteps: 3, minChange: 2, minSd: 2, threshold: 3,
})
export const masked = Object.freeze(cells.filter(i => {
  const x = i % columns
  const y = Math.floor(i / columns)
  return isMasked(x, y) || (x === 3 && (y === 4 || y === 5))
}))
const live = cells.filter(i => !masked.includes(i))

function motion(previous, current) {
  const differences = new Float64Array(count)
  for (const cell of live) {
    const offset = Math.floor(cell / columns) * side * width + (cell % columns) * side
    let total = 0
    for (let y = 0; y < side; y++) {
      const row = offset + y * width
      for (let p = row; p < row + side; p++) total += Math.abs(current[p] - previous[p])
    }
    differences[cell] = total / (side * side)
  }
  return differences
}

// The last three differences are excluded from both baseline moments.
function deviation(history, cell) {
  const { baselineSteps, recentSteps, minChange, minSd } = config
  let sum = 0, squares = 0, recent = 0
  for (let i = 0; i < baselineSteps; i++) {
    const delta = history[i][cell]
    sum += delta
    squares += delta * delta
  }
  for (let i = baselineSteps; i < history.length; i++) recent += history[i][cell]
  const mean = sum / baselineSteps
  const shift = recent / recentSteps - mean
  if (Math.abs(shift) < minChange) return 0
  const sd = Math.sqrt(Math.max(0, squares / baselineSteps - mean * mean))
  return shift / Math.max(minSd, sd)
}

// Feed exactly one 10 Hz sample per call, including null for missing frames.
export function createDetector() {
  let previous = null
  const history = []
  const window = config.baselineSteps + config.recentSteps
  return function observe(image) {
    const scores = Array(count).fill(0)
    if (image === null) {
      previous = null
      history.length = 0
      return { status: 'gap', scores }
    }
    if (!(image instanceof Uint8Array) || image.length !== width * height) {
      throw new Error('Expected a 320x180 gray8 frame or null')
    }
    if (previous) history.push(motion(previous, image))
    previous = new Uint8Array(image)
    if (history.length > window) history.shift()
    if (history.length < window) return { status: 'warmup', scores }
    for (const cell of live) scores[cell] = deviation(history, cell)
    return { status: 'ready', scores }
  }
}

const neighbors = cells.map(cell => cells.filter(other =>
  Math.abs(cell % columns - other % columns) <= 1 &&
  Math.abs(Math.floor(cell / columns) - Math.floor(other / columns)) <= 1))

// Emit the strongest member of each new same-sign connected region. Keep
// tracking the region while it overlaps or touches one from the previous tick.
export function selectEvents(analysis, threshold = analysis.config.threshold) {
  if (!Number.isFinite(threshold) || threshold <= 0) throw new Error('Expected a positive threshold')
  const events = []
  const eligible = cells.filter(cell => !analysis.masked.includes(cell))
  let previous = new Int8Array(count)
  for (const [tick, { status, scores }] of analysis.frames.entries()) {
    if (status !== 'ready') {
      previous.fill(0)
      continue
    }
    const signs = new Int8Array(count)
    const seen = new Uint8Array(count)
    for (const cell of eligible) {
      if (Math.abs(scores[cell]) >= threshold) signs[cell] = Math.sign(scores[cell])
    }
    for (const seed of eligible) {
      const sign = signs[seed]
      if (!sign || seen[seed]) continue
      let peak = seed, continuing = false
      const region = [seed]
      seen[seed] = 1
      for (const cell of region) {
        if (Math.abs(scores[cell]) > Math.abs(scores[peak])) peak = cell
        for (const near of neighbors[cell]) {
          if (previous[near] === sign) continuing = true
          if (!seen[near] && signs[near] === sign) {
            region.push(near)
            seen[near] = 1
          }
        }
      }
      if (!continuing) events.push({ tick, cell: peak, score: scores[peak] })
    }
    previous = signs
  }
  return events
}
