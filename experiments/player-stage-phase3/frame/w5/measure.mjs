import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { startMonitor, validateMonitorRow } from "../w4/monitor.mjs";
import { validateSender, validateSize } from "../receiver/check.mjs";
import { parseTraces, summarize } from "./analyze.mjs";

// Reuse the resident process, mutex acquisition timestamps and sample format from W4.
export { startMonitor as startMeasurement };

function text(path) {
  assert(isAbsolute(path) && realpathSync(path) === path, "Expected an absolute, direct trace path");
  return readFileSync(path, "utf8");
}

function readMonitor(directory) {
  const info = JSON.parse(text(join(directory, "monitor.json")));
  validateSender(info.name);
  validateSize(info);
  assert(Number.isSafeInteger(info.pid) && info.pid > 0);
  assert.equal(info.sha256, "84f2ec427b9508e410b8e1c9ac4e4326ecf878575a87407d44a6c690249fd168");
  const rows = text(join(directory, "monitor.jsonl")).trimEnd().split(/\r?\n/).map(line => JSON.parse(line));
  assert.equal(rows[0].type, "ready");
  assert.equal(rows.at(-1).type, "stopped");
  const frequency = rows[0].qpcFrequency;
  let previous = 0;
  const marks = new Map();
  for (const row of rows) {
    validateMonitorRow(row, info);
    assert.equal(row.qpcFrequency, frequency, "Monitor QPC frequency changed");
    assert(row.qpcTicks > previous, "Non-increasing monitor time");
    previous = row.qpcTicks;
    if (row.type === "ready") assert.equal(row, rows[0]);
    if (row.type === "stopped") assert.equal(row, rows.at(-1));
    if (row.type === "mark") {
      assert(row.label && !marks.has(row.label), "Duplicate or missing mark");
      marks.set(row.label, row.qpcTicks);
    }
  }
  const start = marks.get("start"), end = marks.get("end");
  assert(start < end, "Missing or reversed start/end marks");
  return { info, rows, frequency, start, end };
}

// Both monitors use the primary receiver's interval. The end marker only
// confirms that the requested duration was covered; scheduling jitter cannot
// extend the measurement.
export function measurementWindow({ directory, durationMs }) {
  const { start, end, frequency } = readMonitor(directory);
  assert(Number.isSafeInteger(durationMs) && durationMs > 0);
  const length = durationMs * frequency / 1000;
  assert(Number.isSafeInteger(length) && length > 0 && start + length <= end,
    "Insufficient time between measurement marks");
  return { startTick: start, endTick: start + length, frequency };
}

function checkMonitor(rows, traces, window, connection) {
  const { startTick, endTick } = window;
  const { sender, polls, render } = traces;
  for (const trace of [sender, polls, ...(render ? [render] : [])]) {
    assert(trace[0][0] < startTick && trace.at(-1)[0] >= endTick, "Trace does not span the window");
  }
  const frames = rows.filter(row => row.type === "frame");
  const before = frames.findLast(row => row.qpcTicks < startTick);
  const after = frames.find(row => row.qpcTicks >= endTick);
  assert(before && after, "No receiver evidence surrounding the window");
  assert(!before.zero && before.connection === connection, "No image before measurement");
  const byTick = new Map(polls.map((row, index) => [row[0], index]));
  let previous, next = 0, changes = 0;
  for (const row of rows) {
    const t = row.qpcTicks;
    const inside = startTick <= t && t < endTick;
    if (inside) {
      assert(row.type === "frame" || (row.type === "mark" && row.label === "start"),
        "Non-steady event in measurement window");
      assert.equal(row.connection, connection, "Unexpected receiver connection");
    }
    if (row.type !== "frame") continue;
    const index = byTick.get(t);
    assert(index !== undefined, "Frame without corresponding poll");
    const poll = polls[index];
    assert(poll[2] === row.connection && poll[3] === row.frame, "Frame/poll mismatch");
    const changed = row.connection !== previous?.connection || row.sample !== previous.sample;
    assert.equal(row.changed, changed, "Inconsistent receiver sample");
    previous = row;
    if (!inside) continue;
    assert(!row.file && !row.zero, "Capture or transparent frame during measurement");
    if (!changed) continue;
    // Sampling changed under the same lock, so there must have been a completed
    // upload since the preceding poll. A different Stage's CSV cannot be substituted.
    while (next < sender.length && sender[next][0] <= t) next++;
    assert(next && sender[next - 1][0] > polls[index - 1][0], "Image changed without a matching transfer");
    changes++;
  }
  assert(changes > 0, "No image changes observed during measurement");
  return changes;
}

export function analyzeRun({ directory, name, width, height, senderCsv, renderCsv, window }) {
  const { info, rows, frequency, start, end } = readMonitor(directory);
  assert.deepEqual([info.name, info.width, info.height], [name, width, height]);
  assert.equal(frequency, window.frequency);
  assert(Math.abs(start - window.startTick) * 1000 <= 250 * frequency,
    "Receiver start mark differs from the primary by over 250 ms");
  assert(start < window.endTick && end >= window.endTick, "Receiver marks do not cover measurement end");
  const match = /^(unity|twod)\.([1-9]\d*)\.sender\.csv$/.exec(basename(senderCsv));
  assert(match, "Expected a process-specific sender CSV");
  assert(Number(match[2]) <= 0xffffffff && Number(match[2]) !== info.pid, "Invalid sender PID");
  if (match[1] === "unity") {
    assert.equal(renderCsv, join(dirname(senderCsv), "unity." + match[2] + ".render.csv"));
  } else {
    assert.equal(renderCsv, undefined, "A 2D sender does not have a Unity render CSV");
  }
  const traces = parseTraces({
    window, pollsCsv: text(join(directory, "polls.csv")),
    senderCsv: text(senderCsv), renderCsv: renderCsv === undefined ? undefined : text(renderCsv)
  });
  const result = summarize(traces, { window, width, height });
  const sampleChanges = checkMonitor(rows, traces, window, result.connection);
  return { ...result, name, width, height, receiverPid: info.pid, senderPid: Number(match[2]), sampleChanges };
}
