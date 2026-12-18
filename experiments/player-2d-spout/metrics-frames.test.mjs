import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { join } from "node:path";
import test from "node:test";
import { checkBinaries, checkSnapshotWatch, validateRun } from "./metrics-main.mjs";
import { electronLaunch } from "./stage-setup.mjs";
import { height, markFrame, summarizeSpoutMetrics, traceSender, width } from "./metrics-frames.mjs";

test("requires an isolated Stage copy, test UUID, private profile and app data", () => {
  const dir = join(import.meta.dirname, "out/stage-abcdef");
  const slotName = "test-" + randomUUID();
  const profile = join(dir, "profile");
  const appData = join(dir, "appData");
  const config = {
    dir, slotName, profile, appData, model: join(dir, "model"), slot: join(profile, "slots", slotName),
    helper: join(dir, "native/spout2/out/production/spout2-sender.exe"),
    name: "RiggingLab-Stage-" + slotName
  };
  // Check the same launch arguments and environment without starting Electron.
  const { args: argv, options: { cwd, env } } = electronLaunch(config, "stage-main.mjs");
  validateRun(dir, slotName, config, cwd, argv, env);
  assert.throws(() => validateRun(dir, "test-other", config, dir, argv, env));
  assert.throws(() => validateRun(dir, slotName, config, "other", argv, env));
  assert.throws(() => validateRun(dir, slotName, config, dir, [...argv, "--profile=x"], env));
  assert.throws(() => validateRun(dir, slotName, config, dir, argv, { ...env, APPDATA: "other" }));
});

test("refuses either ordinary binary and a different isolated helper copy", () => {
  const safe = Buffer.from("RiggingLabPhase2SenderList\0RiggingLabPhase2Active\0");
  const mixed = Buffer.concat([safe, Buffer.from("ActiveSenderName\0")]);
  const hashes = checkBinaries("fixture", () => safe);
  assert.equal(hashes.helper, hashes.original);
  for (const name of ["spout2-sender.exe", "spout2-sender-isolated.exe", "watch-isolated.exe"]) {
    assert.throws(() => checkBinaries("fixture", file => file.endsWith(name) ? mixed : safe));
  }
  assert.throws(() => checkBinaries("fixture", file =>
    file.endsWith("spout2-sender.exe") ? Buffer.concat([safe, Buffer.from("x")]) : safe));
});

test("snapshot probe requires a distinct isolated binary with the expected test markers", () => {
  const privateNames = "RiggingLabPhase2SenderList\0RiggingLabPhase2Active\0";
  const markers = "Cannot read snapshot\0Expected isolated Stage sender\0--test-markers\0";
  const reader = data => path => Buffer.from(path.endsWith("watch-snapshot-isolated.exe") ? data : privateNames);
  assert.equal(checkSnapshotWatch(reader(privateNames + markers)).file, "watch-snapshot-isolated.exe");
  assert.throws(() => checkSnapshotWatch(reader(privateNames + markers + "SpoutSenderNames\0")));
  assert.throws(() => checkSnapshotWatch(reader(privateNames + "other observer\0")));
  assert.throws(() => checkSnapshotWatch(() => Buffer.from(privateNames + markers)));
});

test("the two opaque markers survive row reversal and straight-alpha conversion", () => {
  const frame = new Uint8Array(width * height * 4);
  const id = Buffer.from("000102030405060708090a0b0c0d0e0f", "hex");
  const marker = markFrame(frame, id, 3, 258);
  const stride = width * 4;
  const result = Buffer.alloc(frame.length);
  for (let y = 0; y < height; ++y) {
    result.set(frame.subarray(y * stride, (y + 1) * stride), (height - 1 - y) * stride);
  }
  const head = result.subarray(0, 32);
  assert.equal(head.toString("hex"), marker);
  assert.deepEqual(head, result.subarray(-32));
  assert(!result.subarray(32, -32).some(Boolean));
  for (let i = 3; i < 32; i += 4) assert.equal(head[i], 255);
  const rgb = head.filter((_, i) => i % 4 !== 3);
  assert.deepEqual(rgb.subarray(0, 16), id);
  assert.equal(rgb.readUInt32LE(16), 3);
  assert.equal(rgb.readUInt32LE(20), 258);
  assert.throws(() => markFrame(frame.subarray(4), id, 3, 259));
});

test("preserves pending callbacks, errors, false write results and the original method", () => {
  let done;
  const write = (_frame, callback) => { done = callback; return false; };
  const child = Object.assign(new EventEmitter(), { pid: 20, stdin: { write } });
  const log = { senders: [], writes: [] };
  let time = 0;
  const detach = traceSender(log, child, () => ++time);
  const frame = new Uint8Array(width * height * 4);
  let called = 0;
  assert.equal(child.stdin.write(frame, () => called++), false);
  assert.equal(called, 0);
  assert.equal(log.writes[0].backpressure, true);
  done();
  assert.equal(called, 1);
  assert.equal(log.writes[0].doneAt, 3);
  const failure = new Error("pipe");
  child.stdin.write(frame, error => assert.equal(error, failure));
  done(failure);
  assert.equal(log.writes[1].failed, true);
  assert.notEqual(log.writes[0].marker, log.writes[1].marker);
  child.emit("close", 1, null);
  assert.equal(log.senders[0].exit.code, 1);
  detach();
  assert.equal(child.stdin.write, write);
});

function sample() {
  const writes = [5, 12, 15, 18, 40].map((at, i) => ({
    at, sequence: i + 1, generation: i < 4 ? 1 : 2, doneAt: at + 1, marker: String(i + 1)
  }));
  return {
    name: "fixture", start: 0, end: 50, writes,
    periods: [{ label: "A", start: 10, end: 20 }],
    senders: [{ generation: 1, pid: 50 }, { generation: 2, pid: 55 }],
    events: [[1, 10], [2, 14], [4, 22], [5, 45]].map(([sequence, at], i) => ({
      name: "fixture", width, height, dxgiFormat: 28, connection: i === 3 ? 2 : 1,
      poll: i + 1, elapsedMs: at - 1, at, zero: false, head: String(sequence), tail: String(sequence)
    }))
  };
}

test("separates write cohorts, actual arrivals, trailing notices, gaps and reconnections", () => {
  const report = summarizeSpoutMetrics(sample());
  assert.equal(report.total.writes, 5);
  assert.equal(report.total.observed, 4);
  assert.deepEqual(report.total.missing, [3]);
  assert.equal(report.reconnections, 1);
  assert.deepEqual(report.connections, [1, 2]);
  assert.equal(report.senders[1].firstWriteToNoticeMs, 5);
  const [a] = report.periods;
  assert.equal(a.writes, 3);
  assert.equal(a.writeFps, 300);
  assert.equal(a.observed, 2);
  assert.equal(a.arrivalFps, 200);
  assert.equal(a.writeToNoticeMs.p95, 4);
  assert.equal(a.noticeIntervalMs.p95, 4);
  assert.equal(report.total.watchIntervalMs.max, 23);
});

test("rejects foreign, split, duplicate or malformed notices and counts reordered IDs once", () => {
  const log = sample();
  const base = log.events[2];
  log.events.splice(3, 1, ...[
    { dxgiFormat: 87 }, { zero: true }, { tail: "3" }, { head: "x", tail: "x" }, {},
    { head: "3", tail: "3" }, { poll: 1 }
  ].map((patch, i) => ({ ...base, at: 23 + i, elapsedMs: 22 + i, poll: 4 + i, ...patch })));
  log.writes[4].failed = true;
  delete log.writes[4].doneAt;
  const report = summarizeSpoutMetrics(log);
  assert.deepEqual(report.faults, {
    identity: 1, zero: 1, split: 1, unknown: 1, duplicate: 1, order: 1, watcher: 1
  });
  assert.equal(report.total.observed, 4);
  assert.equal(report.total.pipeCompleted, 4);
  assert.deepEqual(report.total.failed, [5]);
  assert.deepEqual(report.total.missing, [5]);
});
