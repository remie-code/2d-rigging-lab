import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

export const width = 1080;
export const height = 1920;

// The product helper flips rows and unpremultiplies RGB. Mark the input's
// last-row left edge and first-row right edge, with alpha 255 at each pixel.
export function markFrame(frame, id, generation, sequence) {
  assert(frame instanceof Uint8Array && frame.byteLength === width * height * 4);
  assert.equal(id.length, 16);
  const rgb = Buffer.alloc(24);
  rgb.set(id);
  rgb.writeUInt32LE(generation, 16);
  rgb.writeUInt32LE(sequence, 20);
  const marker = Buffer.alloc(32, 255);
  for (let i = 0; i < 8; i++) rgb.copy(marker, 4 * i, 3 * i, 3 * i + 3);
  frame.set(marker, frame.byteLength - width * 4);
  frame.set(marker, width * 4 - marker.length);
  return marker.toString("hex");
}

// Only the already isolated child's pipe is wrapped. Preserve write's return
// value and callback timing: false means queued with backpressure, not dropped.
export function traceSender(log, child, now) {
  const generation = log.senders.length + 1;
  const id = randomBytes(16);
  const sender = { generation, pid: child.pid, id: id.toString("hex"), attached: now() };
  log.senders.push(sender);
  child.once("close", (code, signal) => {
    sender.exit = { code, signal, at: now() };
  });
  const write = child.stdin.write;
  child.stdin.write = function (frame, ...args) {
    const callback = args.pop();
    assert.equal(typeof callback, "function", "Expected a product frame write callback");
    const sequence = log.writes.length + 1;
    const marker = markFrame(frame, id, generation, sequence);
    const row = { sequence, generation, marker, at: now() };
    log.writes.push(row);
    try {
      const accepted = write.call(this, frame, ...args, function (error) {
        row.doneAt = now();
        if (error) row.failed = true;
        return callback.call(this, error);
      });
      row.backpressure = !accepted;
      return accepted;
    } catch (error) {
      row.failed = true;
      throw error;
    }
  };
  return () => { child.stdin.write = write; };
}

function distribution(values) {
  if (!values.length) return null;
  values.sort((a, b) => a - b);
  const quantile = q => values[Math.ceil(q * values.length) - 1];
  return { n: values.length, min: values[0], p50: quantile(.5), p95: quantile(.95), max: values.at(-1) };
}

function intervals(rows, key) {
  return distribution(rows.slice(1).map((row, i) => row[key] - rows[i][key]));
}

export function summarizeSpoutMetrics(log) {
  const byMarker = new Map(log.writes.map(row => [row.marker, row]));
  assert.equal(byMarker.size, log.writes.length);
  const seen = new Set();
  const notices = [];
  const faults = { identity: 0, zero: 0, split: 0, unknown: 0, duplicate: 0, order: 0, watcher: 0 };
  let highest = 0;
  let previous;
  for (const event of log.events) {
    if (event.name !== log.name || event.width !== width || event.height !== height ||
        event.dxgiFormat !== 28) {
      faults.identity++;
      continue;
    }
    if (!Number.isSafeInteger(event.connection) || event.connection < 1 ||
        !Number.isSafeInteger(event.poll) || event.poll < 1 || !Number.isFinite(event.elapsedMs) ||
        (previous && (event.connection < previous.connection || event.poll <= previous.poll ||
          event.elapsedMs < previous.elapsedMs))) {
      faults.watcher++;
      continue;
    }
    previous = event;
    if (event.zero) { faults.zero++; continue; }
    if (event.head !== event.tail) { faults.split++; continue; }
    const write = byMarker.get(event.head);
    if (!write || event.at < write.at) { faults.unknown++; continue; }
    if (seen.has(write.sequence)) { faults.duplicate++; continue; }
    if (write.sequence < highest) faults.order++;
    highest = Math.max(highest, write.sequence);
    seen.add(write.sequence);
    notices.push({
      sequence: write.sequence, generation: write.generation, connection: event.connection,
      at: event.at, elapsedMs: event.elapsedMs, writeAt: write.at
    });
  }

  function period({ label, start, end }) {
    const durationMs = end - start;
    assert(durationMs > 0);
    const inside = at => at >= start && at < end;
    const attempted = log.writes.filter(row => inside(row.at));
    const completed = attempted.filter(row => row.doneAt !== undefined && !row.failed);
    const matched = notices.filter(row => inside(row.writeAt));
    const arrivals = notices.filter(row => inside(row.at));
    return {
      label, start, end, durationMs,
      writes: attempted.length, pipeCompleted: completed.length,
      failed: attempted.filter(row => row.failed).map(row => row.sequence),
      pending: attempted.filter(row => !row.failed && row.doneAt === undefined).map(row => row.sequence),
      observed: matched.length, missing: attempted.filter(row => !seen.has(row.sequence)).map(row => row.sequence),
      arrivals: arrivals.length, writeFps: attempted.length * 1000 / durationMs,
      arrivalFps: arrivals.length * 1000 / durationMs,
      writeToNoticeMs: distribution(matched.map(row => row.at - row.writeAt)),
      noticeIntervalMs: intervals(arrivals, "at"),
      watchIntervalMs: intervals(arrivals, "elapsedMs")
    };
  }

  const connections = [...new Set(notices.map(row => row.connection))];
  const senders = log.senders.map(({ generation, pid }) => {
    const writes = log.writes.filter(row => row.generation === generation);
    const received = notices.filter(row => row.generation === generation);
    return {
      generation, pid, writes: writes.length, observed: received.length,
      connections: [...new Set(received.map(row => row.connection))],
      firstWriteToNoticeMs: received.length ? received[0].at - writes[0].at : null
    };
  });
  return {
    name: log.name, watchPid: log.watchPid, errors: log.errors,
    faults, connections, reconnections: Math.max(0, connections.length - 1), senders,
    total: period({ label: "all", start: log.start, end: log.end }),
    periods: log.periods.map(period)
  };
}
