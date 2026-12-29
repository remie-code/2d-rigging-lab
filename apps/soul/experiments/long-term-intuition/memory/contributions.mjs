// Scores have already been calibrated and adjusted for habituation by the caller.
export function contributions(candidates, { mode = 'overlap', limit = 3 } = {}) {
  if (!Array.isArray(candidates)) throw new TypeError('Expected an array of candidates')
  if (mode !== 'overlap' && mode !== 'strongest') throw new RangeError('Unknown contribution mode')
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('Expected a positive integer limit')
  for (const candidate of candidates) {
    if (typeof candidate?.id !== 'string' || !candidate.id.trim()
      || typeof candidate.experienceId !== 'string' || !candidate.experienceId.trim()) {
      throw new TypeError('Expected candidate and experience IDs')
    }
    if (!Number.isFinite(candidate.score) || candidate.score < 0 || candidate.score > 1) {
      throw new RangeError('Expected a score from 0 to 1')
    }
  }

  const representatives = new Map()
  const contributors = []
  const skipped = []
  let score = 0
  for (const candidate of [...candidates].sort((a, b) => b.score - a.score)) {
    const { id, experienceId } = candidate
    if (candidate.score === 0) {
      skipped.push({ ...candidate, reason: 'zero' })
      continue
    }
    if (representatives.has(experienceId)) {
      skipped.push({ ...candidate, reason: 'duplicate', duplicateOf: representatives.get(experienceId) })
      continue
    }
    representatives.set(experienceId, id)
    const rank = contributors.length
    if (rank && mode === 'strongest') {
      skipped.push({ ...candidate, reason: 'strongest' })
    } else if (rank >= limit) {
      skipped.push({ ...candidate, reason: 'limit' })
    } else {
      // Use the headroom above the strongest score for every rank.
      const contribution = rank ? (1 - contributors[0].score) * candidate.score * 2 ** -rank : candidate.score
      if (score + contribution === score) {
        skipped.push({ ...candidate, reason: 'saturated' })
      } else {
        score = Math.min(1, score + contribution)
        contributors.push({ ...candidate, contribution })
      }
    }
  }
  return { score, contributors, skipped }
}
