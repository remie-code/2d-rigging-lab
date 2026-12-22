import { experienceConfig } from './experience.mjs'

// Rebuild classifications in confirmation order, independently for each recording.
// More than one member can point to the same earlier match, so count at the root.
export function applyHabituation(built, similarityThreshold = experienceConfig.similarityThreshold, coefficient = 0.7) {
  for (const value of [similarityThreshold, coefficient]) {
    if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError('Expected a value in [0, 1]')
  }
  const experiences = []
  const counts = new Map()
  for (const item of built.experiences) {
    const best = item.matches[0]
    const matchedIndex = item.comparable && best?.similarity > 0 && best.similarity >= similarityThreshold
      ? best.index : null
    const groupIndex = matchedIndex === null ? item.index : experiences[matchedIndex].groupIndex
    const count = (counts.get(groupIndex) ?? 0) + 1
    counts.set(groupIndex, count)
    const factor = count === 1 ? 1 : coefficient ** (count - 1)
    const adjustedStrength = item.strength * factor
    experiences.push({
      ...item, matchedIndex, groupIndex, count, factor, adjustedStrength,
      retained: adjustedStrength >= built.threshold,
    })
  }
  return { ...built, similarityThreshold, coefficient, experiences }
}
