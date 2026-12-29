import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DEFAULTS, strength } from '../engine/replay.mjs'
import { timeline } from '../matching/read.mjs'
import { contributions } from './contributions.mjs'

const read = path => JSON.parse(readFileSync(new URL('../' + path, import.meta.url), 'utf8'))
const threshold = 1 - DEFAULTS.sensitivity
let totalRows = 0
let totalCandidates = 0
for (const { clipId } of read('stimuli/clips.json')) {
  for (const snapshot of ['month-earlier', 'previous-day']) {
    const data = read('tmp/matching/' + clipId + '/' + snapshot + '.json')
    const source = read('tmp/memory/' + clipId + '/' + snapshot + '-experiences.json')
    assert.equal(data.commit, source.commit)
    assert.equal(data.clipId, clipId)
    assert.equal(data.snapshot, snapshot)
    const memory = new Map(source.experiences.map(e => [e.id, e]))
    const counts = { rows: 0, withDuplicates: 0, overlapOnly: 0 }
    for (const method of ['semantic', 'visual', 'combined', 'lexical']) {
      for (const grain of ['moment', 'sequence', 'episode']) {
        for (const row of timeline(data, method, grain)) {
          const candidates = row.candidates.map(c => {
            assert.equal(memory.get(c.id).experienceId, c.experienceId)
            return { ...c, score: row.zeroVariance ? 0 : strength(method, c.score) }
          })
          const strongest = contributions(candidates, { mode: 'strongest' })
          const { score, contributors, skipped } = contributions(candidates)
          const duplicates = skipped.filter(c => c.reason === 'duplicate')
          assert.ok(strongest.score <= score && score <= 1 && contributors.length <= 3)
          assert.equal(contributors.length, new Set(contributors.map(e => e.experienceId)).size)
          assert.equal(contributors.length + skipped.length, candidates.length)
          assert.equal(score, contributors.reduce((sum, c) => sum + c.contribution, 0))
          for (const c of duplicates) assert.equal(c.experienceId, memory.get(c.duplicateOf).experienceId)
          if (strongest.score < threshold && score >= threshold) counts.overlapOnly++
          if (duplicates.length) counts.withDuplicates++
          counts.rows++
          totalCandidates += candidates.length
          if (clipId === 'arknights' && method === 'semantic' && grain === 'sequence'
            && [219872, 266016].includes(row.timeMs)) {
            console.log(clipId, snapshot, row.timeMs, strongest.score, score)
            for (const c of [...contributors, ...duplicates.filter(d => contributors.some(e => e.id === d.duplicateOf))]) {
              const { path, startLine } = memory.get(c.id)
              console.log(c.id, path, startLine, c.score, c.contribution ?? 'duplicate of ' + c.duplicateOf)
            }
          }
        }
      }
    }
    assert.equal(counts.rows, data.results.length)
    totalRows += counts.rows
    console.log(clipId, snapshot, counts)
  }
}
console.log({ totalRows, totalCandidates })
