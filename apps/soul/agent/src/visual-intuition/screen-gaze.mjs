import { CELL_COUNT } from "./detector.mjs";

const COLUMNS = 16;
const ROWS = CELL_COUNT / COLUMNS;
const STEP_MS = 100;
const TTL_MS = 300;
const center = { x: 0.5, y: 0.5 };

// Match the 16x9 replay in experiments/chappy-stage3d-motion/gaze/run.py.
// The peak cell gates acceptance. Only then refine it to a local centroid.
function select(scores, elapsed, previous) {
  if (scores?.length !== CELL_COUNT) throw new TypeError("Expected 16x9 screen scores");
  let peak = 0, widespread = 0;
  for (let i = 0; i < CELL_COUNT; i++) {
    if (!Number.isFinite(scores[i])) throw new TypeError("Expected finite screen scores");
    if (scores[i] > 3) widespread++;
    if (scores[i] > scores[peak]) peak = i;
  }
  if (scores[peak] < 4 || widespread >= 52 || elapsed < 8 || (elapsed < 16 && scores[peak] < 8)) return null;
  const column = peak % COLUMNS, row = Math.floor(peak / COLUMNS);
  const dx = (column + 0.5) / COLUMNS - previous.x;
  const dy = (row + 0.5) / ROWS - previous.y;
  if (elapsed < 21 && Math.hypot(dx, dy) <= 0.16) return null;

  let x = 0, y = 0, total = 0;
  for (let r = Math.max(0, row - 1); r <= Math.min(ROWS - 1, row + 1); r++) {
    for (let c = Math.max(0, column - 1); c <= Math.min(COLUMNS - 1, column + 1); c++) {
      const weight = Math.max(0, scores[r * COLUMNS + c]) ** 2;
      x += weight * ((c + 0.5) / COLUMNS);
      y += weight * ((r + 0.5) / ROWS);
      total += weight;
    }
  }
  return { x: x / total, y: y / total };
}

// Increasing 100 ms ticks. Publish a new point immediately, leaving the
// eye/head response delay to the body. Strength scales its offset from center.
export function createScreenGaze() {
  let lastTick, accepted, point, active;
  function reset() {
    lastTick = -1;
    accepted = -12;
    point = center;
    active = false;
  }
  reset();

  function observe(tick, scores) {
    if (!Number.isSafeInteger(tick) || tick <= lastTick) {
      throw new RangeError("Expected increasing nonnegative 100 ms ticks");
    }
    const next = select(scores, tick - accepted, point);
    if ((tick - lastTick) * STEP_MS >= TTL_MS) active = false;
    lastTick = tick;
    if (next) {
      point = next;
      accepted = tick;
      active = true;
    }
    const age = tick - accepted;
    if (!active || age > 27) return null;
    return { ...point, strength: Math.min(1, (27 - age) / 16), ttlMs: TTL_MS };
  }
  return { observe, reset };
}
