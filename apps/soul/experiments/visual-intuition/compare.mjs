// Post-hoc descriptions of saved events only. This never writes an analysis
// or feeds event grouping back into the detector.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { datasetRoot } from './dataset.mjs'
import { isDeepStrictEqual } from 'node:util'
import { analyze } from './analyze.mjs'
import { selectEvents } from './detector.mjs'
import { sources } from './sources.mjs'

function median(values) {
  if (!values.length) return null
  const ordered = [...values].sort((a, b) => a - b)
  const middle = Math.floor(values.length / 2)
  return (ordered[middle] + ordered[ordered.length - middle - 1]) / 2
}

// Count regions before temporal suppression by running the identical spatial
// grouping with no prior frame. In all other metrics keep the original events.
export function summarize(analysis) {
  const { config, masked, frames, events } = analysis
  const { stepMs, threshold } = config
  const counts = Array(frames.length).fill(0)
  for (const event of events) counts[event.tick]++
  let ready = 0, regions = 0, groups = 0, last = null
  let peakCount = 0, peakTick = null, rolling = 0
  const intervalsMs = [], ticks = []
  for (const [tick, frame] of frames.entries()) {
    rolling += counts[tick] - (counts[tick - 1000 / stepMs] ?? 0)
    if (rolling > peakCount) {
      peakCount = rolling
      peakTick = Math.max(0, tick + 1 - 1000 / stepMs)
    }
    if (frame.status !== 'ready') {
      last = null
      continue
    }
    ready++
    regions += selectEvents({ config, masked, frames: [frame] }, threshold).length
    if (!counts[tick]) continue
    if (last !== null) intervalsMs.push((tick - last) * stepMs)
    if (last === null || (tick - last) * stepMs > 500) groups++
    last = tick
    ticks.push(tick)
  }
  const rate = n => n ? Number((events.length * 60000 / (n * stepMs)).toFixed(1)) : null
  return {
    totalMs: frames.length * stepMs, readyMs: ready * stepMs, regions,
    suppressed: regions - events.length, events: events.length,
    increases: events.filter(e => e.score > 0).length, decreases: events.filter(e => e.score < 0).length,
    perMinute: rate(frames.length), perReadyMinute: rate(ready),
    distinctTicks: ticks.length, simultaneousTicks: ticks.filter(tick => counts[tick] > 1).length,
    maxAtTick: ticks.reduce((max, tick) => Math.max(max, counts[tick]), 0),
    groups, medianIntervalMs: median(intervalsMs),
    maxIntervalMs: intervalsMs.length ? Math.max(...intervalsMs) : null,
    peakCount, peakTick,
  }
}

const examples = {
  arknights: [36, 37, 180, 193, 215, 220],
  elden: [42, 78, 103, 222, 236, 237, 259, 265],
  endfield: [66, 213, 224, 241, 242, 243, 244, 245, 259],
}
const extended = {
  arknights: [439, 440, 441, 442, 600, 2280, 2281, 2282, 2283, 2284, 2285, 2300, 2405, 2413, 2989],
  elden: [1182, 1187, 1191, 1790, 1800, 2300, 2301, 2695, 2700, 2705],
  endfield: [2250, 2267, 2268, 2269, 2271, 2310, 2311, 2999],
}

export function minuteCounts(analysis) {
  const ticks = 60000 / analysis.config.stepMs
  const bins = Array(Math.ceil(analysis.frames.length / ticks)).fill(0)
  for (const { tick } of analysis.events) bins[Math.floor(tick / ticks)]++
  return bins
}

// Audit the inputs to a single score independently of the detector's history.
// This is a read-only inspection of the two bear entrances, both without gaps.
export function inspectCell(gray, tick, cell, config) {
  const { baselineSteps, recentSteps } = config
  const first = tick - baselineSteps - recentSteps + 1
  if (first < 1 || gray.length < (tick + 1) * 57600) throw new Error('Incomplete history')
  const deltas = []
  const offset = Math.floor(cell / 16) * 20 * 320 + cell % 16 * 20
  for (let step = first; step <= tick; step++) {
    let difference = 0
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) {
      const index = step * 57600 + offset + y * 320 + x
      difference += Math.abs(gray[index] - gray[index - 57600])
    }
    deltas.push(difference / 400)
  }
  const mean = values => values.reduce((a, b) => a + b, 0) / values.length
  const baseline = deltas.slice(0, baselineSteps)
  const average = mean(baseline)
  return {
    baseline: average,
    sd: Math.sqrt(mean(baseline.map(x => (x - average) ** 2))),
    recent: mean(deltas.slice(baselineSteps)),
  }
}
function label(cell) {
  return 'ABCDEFGHIJKLMNOP'[cell % 16] + (1 + Math.floor(cell / 16))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = datasetRoot(process.argv[2])
  for (const name of Object.keys(sources)) {
    const path = join(root, name)
    const m = JSON.parse(await readFile(join(path, 'manifest.json'), 'utf8'))
    const initial = JSON.parse(await readFile(join(path, 'analysis.json'), 'utf8'))
    const gray = await readFile(join(path, 'frames.gray'))
    const { analysis, timings } = analyze(name, m, gray)
    if (!isDeepStrictEqual(analysis, initial)) throw new Error('Initial result differs for ' + name)
    const stats = summarize(initial)
    console.log(name, stats, 'new run', timings)
    if (stats.peakTick !== null) console.log('peak starts at', m.startMs + stats.peakTick * m.stepMs, 'ms')
    console.log('events per elapsed minute (last may be partial)', minuteCounts(initial))
    console.log('first 30 seconds', initial.events.filter(e => e.tick < 300).length, 'events')
    if (name === 'arknights' && m.durationMs === 300000) {
      for (const tick of [440, 2281]) {
        if (m.ptsUs.slice(tick - 33, tick + 1).includes(null)) continue
        console.log(tick, 'D4 motion', inspectCell(gray, tick, 51, initial.config))
      }
    }
    if (m.durationMs === 300000) {
      const last = initial.frames.slice(-600)
      const max = last.reduce((peak, f) => Math.max(peak, ...f.scores.map(Math.abs)), 0)
      console.log('last minute', last.filter(f => f.status === 'ready').length, 'ready, max absolute score', max)
    }
    for (const tick of [...examples[name], ...extended[name]]) {
      if (tick >= initial.frames.length) continue
      const active = initial.frames[tick].scores.filter(x => Math.abs(x) >= initial.config.threshold).length
      const labels = initial.events.filter(e => e.tick === tick).map(e => label(e.cell) + '=' + e.score.toFixed(2))
      const detail = name === 'arknights' ? 'D4 score ' + initial.frames[tick].scores[51].toFixed(2) : ''
      console.log(m.startMs + tick * m.stepMs, 'ms', active, 'active cells', labels.join(', ') || 'no new event', detail)
    }
  }
}
