import { replay } from '../../engine/replay.mjs'

export const past = { A:'日記原文', B:'経験の流れ', C:'将来の状況', D:'仮の会話', E:'B と C の併用' }
export const now = { I:'最新の一言', II:'配信者の流れ', III:'二人の流れ', IV:'二人と映像' }
export const reasons = { accepted:'採用', 'below-threshold':'しきい値未満', interval:'間隔不足',
  habituation:'慣れ', 'zero-variance':'分散ゼロ', 'no-candidates':'候補なし' }

export function time(ms) {
  return Math.floor(ms / 60000) + ':' + (ms / 1000 % 60).toFixed(3).padStart(6, '0')
}

export function pointAt(points, ms) {
  return points.findLastIndex(p => p.availableMs <= ms)
}

export function calculate(points, key, options) {
  return replay(points.map(p => {
    const { event, candidates } = p.conditions[key]
    const { method, grain, timeMs, speechIndex, speechKey, frameMs, frameKey, zeroVariance } = event
    return { method, grain, timeMs, speechIndex, speechKey, frameMs, frameKey, zeroVariance,
      candidates:candidates.map(({experienceId, rank, score}) => ({id:experienceId, experienceId, rank, score})) }
  }), options).events
}

export function evidence(cue, candidate) {
  const rows = Object.entries(candidate.semantic).map(([method, {index, raw, z}]) =>
    ({method, index, raw, z, description:past[method]}))
  if (candidate.visual) rows.push({method:'A', index:candidate.visual.index, description:'画面と照合した原文'})
  return rows.map(row => {
    const {method, index} = row
    const sourceIndex = cue.sourceIndices[method][index]
    return {...row, sourceIndex, source:cue.experience.sources[sourceIndex], text:cue.experience[method][index]}
  })
}
