import assert from "node:assert/strict";
import { validateSize } from "../receiver/check.mjs";

function statistics(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const at = p => sorted[Math.ceil(n * p / 100) - 1];
  return {
    median: (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2,
    p95: at(95), p99: at(99), max: sorted[n - 1]
  };
}

function series(ticks, { startTick, endTick, frequency }) {
  const count = ticks.length;
  assert(count > 0, "No frames in the measurement window");
  return {
    count,
    fps: count * frequency / (endTick - startTick),
    // Endpoint gaps are censored observations, not whole frame intervals.
    startGapMs: (ticks[0] - startTick) * 1000 / frequency,
    endGapMs: (endTick - ticks.at(-1)) * 1000 / frequency,
    intervalMs: statistics(ticks.slice(1).map((tick, i) => (tick - ticks[i]) * 1000 / frequency))
  };
}

function parse(csv, fields, frequency) {
  const lines = csv.replace(/^\uFEFF/, "").replace(/\r?\n$/, "").split(/\r?\n/);
  assert.equal(lines.shift(), "qpcTicks,qpcFrequency," + fields);
  const length = 2 + fields.split(",").length;
  assert(lines.length, "Empty trace " + fields);
  let previous = 0;
  return lines.map(line => {
    assert(/^\d+(,\d+)+$/.test(line), "Malformed trace " + fields);
    const row = line.split(",").map(Number);
    assert(row.length === length && row.every(Number.isSafeInteger), "Invalid row " + fields);
    assert(row[0] > previous, "Non-increasing timestamps " + fields);
    assert.equal(row[1], frequency, "QPC frequency mismatch " + fields);
    previous = row[0];
    return row;
  });
}

// Validate the full files before filtering. A dropped sample or an incomplete
// process trace invalidates the association, even if it falls in the warm-up.
export function parseTraces({ pollsCsv, senderCsv, renderCsv, window }) {
  const { startTick, endTick, frequency } = window;
  assert([startTick, endTick, frequency].every(x => Number.isSafeInteger(x) && x > 0));
  assert(startTick < endTick, "Invalid measurement window");
  const polls = parse(pollsCsv, "connection,frame", frequency);
  const sender = parse(senderCsv, "sequence,dropped", frequency);
  const render = renderCsv === undefined ? null :
    parse(renderCsv, "outputActive,pixelWidth,pixelHeight,previewVisible", frequency);
  sender.forEach((row, index) => {
    assert.equal(row[2], index + 1, "Missing or repeated sender sequence");
    assert.equal(row[3], 0, "Sender dropped timing samples");
  });
  polls.forEach((row, index) => {
    assert(row[2] > 0 && (!index || row[2] >= polls[index - 1][2]), "Invalid connection");
  });
  render?.forEach(([, , active, width, height, visible]) => {
    assert(active <= 1 && visible <= 1, "Invalid renderer flags");
    validateSize({ width, height });
  });
  return { polls, sender, render };
}

export function analyze(options) {
  return summarize(parseTraces(options), options);
}

export function summarize({ polls, sender, render }, { width, height, window }) {
  validateSize({ width, height });
  const { startTick, endTick, frequency } = window;
  const inside = ([tick]) => startTick <= tick && tick < endTick;
  const sends = sender.filter(inside).map(row => row[0]);
  const reads = polls.filter(inside);
  const draws = render?.filter(inside);
  const previewVisible = draws ? draws[0]?.[5] === 1 : null;
  for (const [, , active, w, h, visible] of draws ?? []) {
    assert.equal(active, 1, "Output disabled during measurement");
    assert.deepEqual([w, h], [width, height], "Render dimensions changed");
    assert.equal(visible === 1, previewVisible, "Preview changed during measurement");
  }

  const connection = reads[0]?.[2];
  const received = [], delays = [];
  let carryInPolls = 0, duplicatePolls = 0, next = 0, last = 0;
  for (const [tick, , current] of reads) {
    assert.equal(current, connection, "Receiver reconnected during measurement");
    // Transfer timestamps are sampled before unlocking the same texture mutex.
    // The SDK frame number can be zero. Never count repeated reads as new frames.
    while (next < sends.length && sends[next] <= tick) next++;
    if (!next) {
      carryInPolls++;
    } else if (next === last) {
      duplicatePolls++;
    } else {
      last = next;
      received.push(tick);
      delays.push((tick - sends[next - 1]) * 1000 / frequency);
    }
  }
  // A final send without a subsequent poll inside the window is right-censored.
  const pendingAtEnd = Number(sends.at(-1) > reads.at(-1)?.[0]);
  const firstLaterPoll = polls.find(row => row[0] >= endTick);
  const firstLaterSend = sender.find(row => row[0] >= endTick);
  const acquiredAfterEnd = Number(pendingAtEnd && firstLaterPoll?.[2] === connection &&
    firstLaterPoll !== undefined && (!firstLaterSend || firstLaterPoll[0] < firstLaterSend[0]));
  const missed = sends.length - received.length;
  const pollSeries = series(reads.map(row => row[0]), window);
  return {
    window, connection, previewVisible,
    sent: series(sends, window),
    received: series(received, window),
    rendered: draws ? series(draws.map(row => row[0]), window) : null,
    acquisitionMs: statistics(delays),
    maxPollGapMs: Math.max(pollSeries.startGapMs, pollSeries.endGapMs, pollSeries.intervalMs?.max ?? 0),
    pollCount: reads.length, carryInPolls, duplicatePolls,
    missed, superseded: missed - pendingAtEnd, pendingAtEnd, acquiredAfterEnd,
    coverage: received.length / sends.length
  };
}
