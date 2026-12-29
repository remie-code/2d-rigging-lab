// Measure just the two-timeline decision step. No HTTP server or browser.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import { comparePair } from '../engine/replay.mjs'
import { loadPair } from './load.mjs'

const clips = JSON.parse(await readFile(new URL('../stimuli/clips.json', import.meta.url)))
const results = []
for (const { clipId } of clips) {
  for (const method of ['semantic', 'lexical', 'visual', 'combined']) {
    const pair = await loadPair(clipId, method, 'moment', 'month-earlier')
    const options = [{ sensitivity: 0.4 }, { sensitivity: 0.6 }]
    const reference = options.map(settings => comparePair(pair, settings))
    const timingsMs = []
    for (let i = 0; i < 30; i++) {
      const settings = options[i % 2]
      const start = performance.now()
      const result = comparePair(pair, settings)
      timingsMs.push(performance.now() - start)
      assert.deepEqual(result.totals, reference[i % 2].totals)
      assert.equal(result.earlier.events.length, pair.earlier.rows.length)
      assert.equal(result.recent.events.length, pair.recent.rows.length)
    }
    const sorted = timingsMs.toSorted((a, b) => a - b)
    console.log(clipId, method, sorted[14].toFixed(3), sorted[28].toFixed(3))
    results.push({ clipId, method, timingsMs, rowsPerSide: pair.earlier.rows.length })
  }
}
const report = { node: process.version, basis: 'month-earlier', grain: 'moment', results }
await writeFile(new URL('../tmp/matching/wave-5-b-control.json', import.meta.url), JSON.stringify(report))
