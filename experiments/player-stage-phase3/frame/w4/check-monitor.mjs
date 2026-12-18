import assert from "node:assert/strict";
import { analyzeFrame, digest, validateSender } from "../receiver/check.mjs";
import { imageDifference } from "../w3/evidence.mjs";
import { portrait, sample, size } from "./check.mjs";
import { validateMonitorRow } from "./monitor.mjs";

const sequences = {
  wideHost: ["before", "switch3d", "unity", "switch2d", "returned"],
  widePartner: ["partner-before", "partner-unity", "partner-returned"],
  host: ["before", "switch3d", "unity", "switch2d", "returned", "host-off"],
  partner: ["partner-before", "partner-unity", "partner-returned", "partner-after-host", "partner-off"],
  restarted: ["restarted", "after-partner", "restarted-off"]
};

export function inspectMonitor(role, log, csv, load, dimensions = size) {
  const { name, qpcFrequency: hz } = log[0];
  validateSender(name);
  assert(Number.isSafeInteger(hz) && hz > 0);
  assert.equal(log[0].type, "ready");
  assert.equal(log.at(-1).type, "stopped");
  const labels = Object.create(null), images = new Map();
  const frames = new Map(), polls = [];
  let previous = null, lastTicks = 0, changes = 0;
  for (const row of log) {
    validateMonitorRow(row, { name, ...dimensions });
    assert.equal(row.qpcFrequency, hz);
    assert(Number.isSafeInteger(row.qpcTicks) && row.qpcTicks > lastTicks);
    lastTicks = row.qpcTicks;
    assert(Math.abs((row.qpcTicks - log[0].qpcTicks) * 1000 / hz - (row.elapsedMs - log[0].elapsedMs)) < 0.002);
    if (row.label) {
      assert(!labels[row.label]);
      labels[row.label] = row;
      const type = row.label.endsWith("-off") ? "absent" : row.label.startsWith("switch") ? "mark" : "frame";
      assert.equal(row.type, type);
    }
    if (row.type !== "frame") continue;
    const first = row.connection !== previous?.connection;
    assert.equal(row.changed, first || row.sample !== previous.sample);
    if (first) {
      assert(row.connection > (previous?.connection ?? 0));
      changes = 0;
    }
    if (row.changed) changes++;
    if ((row.changed && changes <= 3) || row.label) assert(row.file, "Missing full frame");
    if (row.file) {
      assert(!images.has(row.file));
      const data = load(row.file);
      assert(sample(data, dimensions).toString("hex") === row.sample, "Invalid image sample");
      if (row.zero) assert(!data.some(Boolean), "Blank sample conceals image");
      images.set(row.file, data);
    }
    frames.set(row.qpcTicks, row);
    previous = row;
  }
  assert.deepEqual(Object.keys(labels), sequences[role]);
  const lines = csv.trim().split(/\r?\n/);
  assert.equal(lines.shift(), "qpcTicks,qpcFrequency,connection,frame");
  let current;
  for (const line of lines) {
    assert.match(line, /^\d+,\d+,\d+,\d+$/);
    const [tick, frequency, connection, frame] = line.split(",").map(Number);
    assert.equal(frequency, hz);
    assert(Number.isSafeInteger(tick) && tick > (polls.at(-1)?.tick ?? log[0].qpcTicks));
    if (frames.has(tick)) {
      current = frames.get(tick);
      frames.delete(tick);
      assert.equal(frame, current.frame);
    }
    assert.equal(connection, current?.connection);
    polls.push({ tick, row: current });
  }
  assert.equal(frames.size, 0);
  const final = labels[sequences[role].at(-1)];
  if (role === "wideHost" || role === "widePartner") {
    // W5 stops the receiver before the Stage. Its last labelled image stays live.
    assert.equal(log.at(-1).connection, final.connection);
    assert(!log.some(row => row.qpcTicks > final.qpcTicks && (row.type === "absent" || row.zero)));
    assert(polls.at(-1).tick < log.at(-1).qpcTicks);
  } else assert(polls.at(-1).tick < final.qpcTicks);
  for (const absence of log.filter(row => row.type === "absent")) {
    const last = polls.findLast(p => p.tick < absence.qpcTicks);
    if (!last) continue;
    const elapsed = log[0].elapsedMs + (last.tick - log[0].qpcTicks) * 1000 / hz;
    assert(Math.abs(elapsed - absence.lastSeenMs) < 0.002, "Last poll missing or stale");
    const next = polls.find(p => p.tick > absence.qpcTicks);
    if (next) assert(next.row.connection > last.row.connection);
  }
  return { name, labels, images, log, polls, hz };
}

export function transition(monitor, mark, before, after) {
  const { log, polls, hz } = monitor;
  const ms = (end, start) => Math.round((end - start) * 1e6 / hz) / 1000;
  const unavailable = log.find(row => row.qpcTicks > mark.qpcTicks && row.qpcTicks < after.qpcTicks &&
    (row.type === "absent" || row.zero));
  assert(unavailable, "No observed gap between senders");
  const previous = polls.findLast(p => p.tick < unavailable.qpcTicks);
  const next = polls.find(p => p.tick >= unavailable.qpcTicks && !p.row.zero);
  assert(previous.tick >= before.qpcTicks && next.tick <= after.qpcTicks);
  assert.equal(previous.row.connection, before.connection);
  assert.equal(next.row.connection, after.connection);
  assert(previous.row.sample === before.sample && next.row.sample === after.sample, "Unexpected transition image");
  assert(after.connection > before.connection);
  const old = polls.filter(p => p.tick >= mark.qpcTicks && p.tick <= previous.tick);
  assert(old.every(p => p.row.connection === before.connection && p.row.sample === before.sample));
  // This is the receiver-observed interval, not a display or OBS timing.
  return {
    oldAfterMarkMs: Math.max(0, ms(previous.tick, mark.qpcTicks)),
    lastOldToFirstNewMs: ms(next.tick, previous.tick),
    observedUnavailableMs: ms(next.tick, unavailable.qpcTicks),
    markToFirstNewMs: ms(next.tick, mark.qpcTicks),
    firstUnavailable: unavailable.type === "absent" ? "absent" : "transparent"
  };
}

export function continuous(monitor, from, to) {
  const { log, polls, hz } = monitor;
  assert.equal(from.connection, to.connection);
  const within = row => row.qpcTicks >= from.qpcTicks && row.qpcTicks <= to.qpcTicks;
  assert(!log.some(row => within(row) && (row.type === "absent" || row.zero)), "Interrupted output");
  let maxGap = 0, last = from.qpcTicks;
  for (const { tick, row } of polls) {
    if (tick < from.qpcTicks || tick > to.qpcTicks) continue;
    assert.equal(row.connection, from.connection);
    maxGap = Math.max(maxGap, tick - last);
    last = tick;
  }
  return Math.round(maxGap * 1e6 / hz) / 1000;
}

export function checkHost(monitor, refs, restart = false) {
  const { labels, images, log } = monitor;
  const expected = new Map(restart ? [[labels.restarted.connection, "twoD"]] : [
    [labels.before.connection, "twoD"], [labels.unity.connection, "unity"], [labels.returned.connection, "twoD"]
  ]);
  const grid = { twoD: sample(refs.twoD).toString("hex"), unity: sample(refs.unity).toString("hex") };
  const stats = {};
  let active = null;
  for (const row of log) {
    if (row.type !== "frame") continue;
    const kind = expected.get(row.connection);
    if (row.zero) {
      assert(!row.label && active !== row.connection, "Blank after visible frame");
      continue;
    }
    assert(kind && grid[kind] === row.sample, "Old or unexpected host image at " + row.elapsedMs);
    if (row.file) {
      const data = images.get(row.file);
      if (row.label) stats[row.label] = portrait(data, kind, refs[kind]);
      else assert(data.equals(refs[kind]), "Wrong image on reconnect");
    }
    active = row.connection;
  }
  if (restart) {
    return { stats, maxPollGapMs: continuous(monitor, labels.restarted, labels["after-partner"]) };
  }
  return { stats,
    switch3d: transition(monitor, labels.switch3d, labels.before, labels.unity),
    switch2d: transition(monitor, labels.switch2d, labels.unity, labels.returned)
  };
}

export function checkPartner(monitor, refs, dimensions = size) {
  const { labels, images, log } = monitor;
  const start = labels["partner-before"], end = labels["partner-after-host"];
  const maxPollGapMs = continuous(monitor, start, end);
  const reference = images.get(start.file);
  const grid = sample(reference, dimensions);
  const hosts = [refs.twoD, refs.unity].map(data => sample(data, dimensions));
  const seen = new Set();
  let changes = 0, maxDifference = 0, minHostDifference = Infinity;
  for (const row of log) {
    if (row.type !== "frame") continue;
    if (row.qpcTicks < start.qpcTicks && row.zero && !row.label) continue;
    assert.equal(row.connection, start.connection);
    assert(!row.zero);
    const bytes = Buffer.from(row.sample, "hex");
    const own = imageDifference(bytes, grid);
    const other = Math.min(...hosts.map(host => imageDifference(bytes, host)));
    assert(own < other && other > 0.05, "Unexpected partner sample at " + row.elapsedMs);
    maxDifference = Math.max(maxDifference, own);
    minHostDifference = Math.min(minHostDifference, other);
    if (row.changed && row.qpcTicks > start.qpcTicks && row.qpcTicks <= end.qpcTicks) changes++;
    if (!row.file) continue;
    const data = images.get(row.file);
    analyzeFrame(data, dimensions);
    assert(imageDifference(data, reference) < Math.min(imageDifference(data, refs.twoD), imageDifference(data, refs.unity)));
    if (row.label) seen.add(digest(data));
  }
  assert(changes > 0 && seen.size > 1, "Stationary partner");
  const captures = Object.values(labels).filter(row => row.type === "frame");
  const intervals = captures.slice(1).map((to, i) => log.filter(row =>
    row.changed && row.qpcTicks > captures[i].qpcTicks && row.qpcTicks <= to.qpcTicks).length);
  return { changes, intervals, uniqueCaptures: seen.size, maxDifference, minHostDifference, maxPollGapMs };
}
