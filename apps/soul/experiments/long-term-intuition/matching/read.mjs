// All candidates are scoped to this recording, snapshot and grain. Only use
// earlierStats on the paired later snapshot, never in the opposite direction.
export function candidatesFor(row, basis = 'snapshot') {
  if (basis === 'snapshot') return row.candidates
  if (basis !== 'month-earlier') throw new Error('Unknown calibration')
  if (row.method === 'combined') return row.earlierCandidates ?? row.candidates
  const { mean, std } = row.earlierStats
  return row.candidates.map(candidate => ({
    ...candidate, score: std > 0 ? (candidate.raw - mean) / std : 0,
  }))
}

export function* timeline(data, method, grain, basis = 'snapshot') {
  for (const row of data.results) {
    if (row.method === method && row.grain === grain) {
      yield { ...row, candidates: candidatesFor(row, basis) }
    }
  }
}
