import { CELL_COUNT, FRAME_BYTES, createDetector } from "./detector.mjs";
import { createHabituation } from "./habituation.mjs";

const WINDOW = 20;
const BEFORE = 10;

function stronger(best, next) {
  const diff = Math.abs(next.score) - Math.abs(best.score);
  return diff > 0 || (diff === 0 && next.tick === best.tick && next.cell < best.cell) ? next : best;
}

/**
 * One instance per window and venue. Pass increasing 100 ms ticks
 * and a 320x180 gray8 frame, or null when unavailable. A jump implies gaps.
 * Process confirmed before started when both are present. Only a confirmed
 * experience has a retained decision. Use resetShortTerm() on a capture
 * interruption with the same known window and continuous clock. Use reset()
 * for a different target or venue, or if identity cannot be established.
 */
export function createVisualIntuition({
  threshold = 16, similarityThreshold = 0.38, coefficient = 0.7, onLookup
} = {}) {
  if (!Number.isFinite(threshold) || threshold <= 0) throw new RangeError("Expected a positive threshold");
  for (const value of [similarityThreshold, coefficient]) {
    if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError("Expected a value in [0, 1]");
  }
  const detector = createDetector(threshold);
  const memory = createHabituation({ threshold, similarityThreshold, coefficient });
  const maps = [];
  let pending = null;
  let lastTick = -1;
  let nextIndex = 0;

  function resetShortTerm() {
    detector.reset();
    maps.length = 0;
    pending = null;
  }

  function resetThoughts() {
    maps.length = 0;
    pending = null;
    memory.reset();
    nextIndex = 0;
  }

  function reset() {
    detector.reset();
    resetThoughts();
    lastTick = -1;
  }

  function finish() {
    const { startTick, endTick, events } = pending;
    const peak = events.reduce(stronger);
    // The last 30 uninterrupted maps must end exactly at s+19. A gap
    // before that point makes the experience unmatchable, even on a jump.
    let values = null;
    if (lastTick === endTick - 1 && maps.length === BEFORE + WINDOW) {
      values = new Float32Array(maps.length * CELL_COUNT);
      for (const [i, scores] of maps.entries()) values.set(scores, i * CELL_COUNT);
    }
    pending = null;
    return memory.confirm({
      index: nextIndex++, startTick, endTick, confirmedTick: endTick,
      events, peak, strength: Math.abs(peak.score)
    }, values);
  }

  function observe(tick, gray, { thinking = true, onScores } = {}) {
    if (!Number.isSafeInteger(tick) || tick <= lastTick || tick > Number.MAX_SAFE_INTEGER - WINDOW) {
      throw new RangeError("Expected increasing nonnegative 100 ms ticks");
    }
    if (gray !== null && (!(gray instanceof Uint8Array) || gray.length !== FRAME_BYTES)) {
      throw new TypeError("Expected a 320x180 gray8 frame or null");
    }

    // One score map feeds both consumers. The reflex does not wait for a
    // thought to be confirmed, and cannot create a thought while it is off.
    const gap = tick !== lastTick + 1;
    if (gap) detector.reset();
    const frame = detector.observe(tick, gray);
    onScores?.(frame?.scores ?? null);
    // Settle [s, s+20) with the previous tick's maps before adding this one.
    const result = thinking && pending && tick >= pending.endTick ? finish() : null;
    lastTick = tick;
    if (!thinking) return { confirmed: null, started: null };
    memory.expire(tick);
    if (gap) maps.length = 0;
    let started = null;
    if (frame) {
      maps.push(frame.scores);
      if (maps.length > BEFORE + WINDOW) maps.shift();
      if (frame.events.length) {
        if (!pending) {
          started = { startTick: tick, endTick: tick + WINDOW };
          pending = { ...started, events: [] };
        }
        pending.events.push(...frame.events);
      }
    } else {
      maps.length = 0;
    }
    if (result?.measurement) onLookup?.(result.measurement);
    return { confirmed: result?.confirmed ?? null, started };
  }

  return { observe, resetThoughts, resetShortTerm, reset, stats: memory.stats };
}
