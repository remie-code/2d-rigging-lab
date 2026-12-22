const MINUTE = 600; // 100 ms ticks
const FULL_WEIGHT = 60 * MINUTE;
const EXPIRES = 90 * MINUTE;

function contribution(age) {
  if (age <= FULL_WEIGHT) return 1;
  return (EXPIRES - age) / (EXPIRES - FULL_WEIGHT);
}

// Signed weighted Dice. Only nonzero elements of the current feature can
// contribute. Visit them in frame/cell order so the replay sums are identical.
function lookup(values, mass, history) {
  const indices = [];
  for (let i = 0; i < values.length; i++) if (values[i]) indices.push(i);
  const matches = [];
  for (const past of history) {
    let shared = 0;
    for (const i of indices) {
      const a = values[i], b = past.values[i];
      if (a * b > 0) shared += Math.min(Math.abs(a), Math.abs(b));
    }
    if (shared > 0) matches.push({
      index: past.index,
      startTick: past.startTick,
      similarity: 2 * shared / (mass + past.mass)
    });
  }
  matches.sort((a, b) => b.similarity - a.similarity || a.startTick - b.startTick);
  return matches.slice(0, 5);
}

export function createHabituation({ threshold, similarityThreshold, coefficient }) {
  const history = [];

  function expire(tick) {
    while (history.length && tick - history[0].confirmedTick >= EXPIRES) history.shift();
  }

  function stats() {
    return {
      historyCount: history.length,
      featureBytes: history.length * (history[0]?.values.byteLength ?? 0)
    };
  }

  function confirm(item, values) {
    const { index, startTick, confirmedTick, strength } = item;
    expire(confirmedTick);
    let mass = 0;
    let matches = [];
    let measurement = null;
    if (values) {
      for (const value of values) mass += Math.abs(value);
      const before = performance.now();
      matches = lookup(values, mass, history);
      measurement = {
        index, startTick, confirmedTick, durationMs: performance.now() - before,
        historyCount: history.length, featureBytes: values.byteLength
      };
    }
    const matched = matches[0]?.similarity >= similarityThreshold
      ? history.find(past => past.index === matches[0].index) : null;

    // Share only a token, never an ancestor, its feature or its running count.
    // Chains survive until their last member expires. Report the oldest live
    // member as the group head, even if the original head has already expired.
    const group = matched?.group ?? Symbol();
    let groupIndex = index, count = 1, priorWeight = 0;
    if (matched) {
      for (const past of history) {
        if (past.group !== group) continue;
        if (count === 1) groupIndex = past.index;
        count++;
        priorWeight += contribution(confirmedTick - past.confirmedTick);
      }
    }
    const factor = priorWeight === 0 ? 1 : coefficient ** priorWeight;
    const adjustedStrength = strength * factor;
    if (values) history.push({ index, startTick, confirmedTick, values, mass, group });
    return {
      confirmed: {
        ...item, comparable: values !== null, matches, matchedIndex: matched?.index ?? null,
        groupIndex, count, effectiveCount: 1 + priorWeight, factor, adjustedStrength,
        retained: adjustedStrength >= threshold
      },
      measurement
    };
  }

  return { confirm, expire, stats, reset() { history.length = 0; } };
}
