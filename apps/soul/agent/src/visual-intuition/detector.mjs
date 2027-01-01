// Method B. Keep the replay geometry and mask, including the two extra
// left-side cells where the stream overlay protrudes.
const WIDTH = 320;
const HEIGHT = 180;
const SIDE = 20;
const COLUMNS = WIDTH / SIDE;
export const CELL_COUNT = COLUMNS * (HEIGHT / SIDE);
export const FRAME_BYTES = WIDTH * HEIGHT;
const BASELINE = 30;
export const RECENT = 3;

const cells = Array.from({ length: CELL_COUNT }, (_, i) => i);
const column = i => i % COLUMNS;
const row = i => Math.floor(i / COLUMNS);
const active = cells.filter(i => {
  const x = column(i), y = row(i);
  return !(y >= 3 && (x < 3 || x >= 13)) && !(x === 3 && (y === 4 || y === 5));
});
const neighbors = cells.map(i => cells.filter(j =>
  Math.abs(column(i) - column(j)) <= 1 && Math.abs(row(i) - row(j)) <= 1));

function motion(previous, current) {
  const differences = new Float64Array(CELL_COUNT);
  for (const cell of active) {
    const offset = row(cell) * SIDE * WIDTH + column(cell) * SIDE;
    let total = 0;
    for (let y = 0; y < SIDE; y++) {
      const start = offset + y * WIDTH;
      for (let i = start; i < start + SIDE; i++) total += Math.abs(current[i] - previous[i]);
    }
    differences[cell] = total / (SIDE * SIDE);
  }
  return differences;
}

function deviation(history, cell) {
  let sum = 0, squares = 0, recent = 0;
  for (let i = 0; i < BASELINE; i++) {
    const value = history[i][cell];
    sum += value;
    squares += value * value;
  }
  for (let i = BASELINE; i < history.length; i++) recent += history[i][cell];
  const mean = sum / BASELINE;
  const shift = recent / RECENT - mean;
  if (Math.abs(shift) < 2) return 0;
  return shift / Math.max(2, Math.sqrt(Math.max(0, squares / BASELINE - mean * mean)));
}

// Each new connected region of one sign contributes one event. Touching
// any same-sign candidate from the previous tick continues an existing one.
function select(tick, scores, threshold, previousSigns) {
  const signs = new Int8Array(CELL_COUNT);
  const seen = new Uint8Array(CELL_COUNT);
  const events = [];
  for (const cell of active) {
    if (Math.abs(scores[cell]) >= threshold) signs[cell] = Math.sign(scores[cell]);
  }
  for (const seed of active) {
    const sign = signs[seed];
    if (!sign || seen[seed]) continue;
    const region = [seed];
    seen[seed] = 1;
    let peak = seed, continuing = false;
    for (const cell of region) {
      if (Math.abs(scores[cell]) > Math.abs(scores[peak])) peak = cell;
      for (const near of neighbors[cell]) {
        if (previousSigns[near] === sign) continuing = true;
        if (!seen[near] && signs[near] === sign) {
          region.push(near);
          seen[near] = 1;
        }
      }
    }
    if (!continuing) events.push({ tick, cell: peak, score: scores[peak] });
  }
  previousSigns.set(signs);
  return events;
}

export function createDetector(threshold) {
  // Input buffers may be reused as soon as observe returns.
  const previous = new Uint8Array(FRAME_BYTES);
  const previousSigns = new Int8Array(CELL_COUNT);
  const history = [];
  let hasPrevious = false;

  function reset() {
    history.length = 0;
    previousSigns.fill(0);
    previous.fill(0);
    hasPrevious = false;
  }

  function observe(tick, gray) {
    if (gray === null) {
      reset();
      return null;
    }
    if (hasPrevious) history.push(motion(previous, gray));
    previous.set(gray);
    hasPrevious = true;
    if (history.length > BASELINE + RECENT) history.shift();
    if (history.length < BASELINE + RECENT) return null;
    const scores = new Float64Array(CELL_COUNT);
    for (const cell of active) scores[cell] = deviation(history, cell);
    return { scores, events: select(tick, scores, threshold, previousSigns) };
  }

  return { observe, reset };
}
