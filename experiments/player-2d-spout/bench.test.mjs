import assert from "node:assert/strict";
import test from "node:test";
import { offerFrame } from "./bench-frames.mjs";
import { analyzeChannel, summarizeLeg } from "./bench-report.mjs";

const plan = { width: 1080, height: 1920, warmupMs: 2000, measureMs: 6000, fps: 60 };

test("opaque head and tail identify lane, generation and slot without changing the body", () => {
  const markers = new Set();
  for (const [lane, generation, slot] of [["A", 1, 9], ["B", 1, 9], ["A", 2, 9], ["A", 1, 10]]) {
    const data = Buffer.alloc(100, 7);
    const pipe = { writable: true, write: bytes => assert.equal(bytes, data) };
    const info = { generation, writes: [] };
    assert(offerFrame({ lane, info, slot, id: Buffer.alloc(12), pipe, data, now: () => 5 }));
    const marker = data.subarray(0, 32);
    assert.deepEqual(marker, data.subarray(-32));
    for (let i = 3; i < 32; i += 4) assert.equal(marker[i], 255);
    assert.deepEqual(data.subarray(32, -32), Buffer.alloc(36, 7));
    assert.deepEqual(info.writes, [{ slot, at: 5, marker: marker.toString("hex") }]);
    markers.add(info.writes[0].marker);
  }
  assert.equal(markers.size, 4);
});

test("a blocked pipe rejects frames rather than queueing them", () => {
  const info = { busy: [], writes: [] };
  const pipe = { writable: true, writableNeedDrain: true, write: () => assert.fail() };
  for (let slot = 0; slot < 100; ++slot) {
    assert.equal(offerFrame({ pipe, info, slot }), false);
  }
  assert.equal(info.busy.length, 100);
  assert.equal(info.writes.length, 0);
});

function sender(generation, writes) {
  return { generation, busy: [], writes: writes.map(([slot, at, marker]) => ({ slot, at, marker })) };
}

function event(head, at, patch) {
  return { name: "A", width: 1080, height: 1920, head, tail: head, at, connection: 1, ...patch };
}

test("readback measures every frame without image IPC or sender activity", () => {
  const cpu = { at: 0, main: { user: 0, system: 0 }, processes: [] };
  const leg = {
    mode: "readback", channels: [], elapsed: 8000, begin: cpu, end: { ...cpu, at: 6000 },
    frames: [1999, 2000, 2020].map((time, i) => ({ time, rendered: time + 1, stageMs: 1, readMs: 3 + i }))
  };
  const result = summarizeLeg(leg, plan);
  assert.equal(result.rendered, 2);
  assert.equal(result.readMs.mean, 4.5);
  assert.equal(result.enqueueMs, null);
  assert.equal(result.ipcRoundTripMs, null);
  assert.deepEqual(result.channels, []);
  for (const patch of [{ readMs: undefined }, { queuedAt: 1 }, { ipcBusy: true }, { returnedAt: 3 }]) {
    const frames = [{ ...leg.frames[1], ...patch }];
    assert.throws(() => summarizeLeg({ ...leg, frames }, plan), /Readback/);
  }
  assert.throws(() => summarizeLeg({ ...leg, channels: [{}] }, plan), /Readback/);
});

test("exclude warm-up and separate gaps, duplicates, corrupt markers and out-of-order events", () => {
  const channel = {
    name: "A", paused: [],
    senders: [sender(1, [[119, 1, "warmup"], [120, 10, "a"], [121, 20, "b"], [122, 30, "c"]])],
    events: [event("", 0, { zero: true }), event("warmup", 2), event("b", 24),
      event("a", 26), event("b", 27), event("c", 31, { tail: "a" }),
      event("c", 32, { name: "B" }), event("foreign", 33)]
  };
  const result = analyzeChannel(channel, plan);
  assert.equal(result.sent, 3);
  assert.equal(result.received, 2);
  assert.deepEqual(result.missing, [122]);
  assert.deepEqual(result.writeToNoticeMs, { n: 2, mean: 10, p50: 4, p95: 16, max: 16 });
  assert.deepEqual(result.faults, { zero: 1, split: 1, unknown: 1, order: 1, duplicate: 1, identity: 1 });
});

test("restart uses a new sender and a persistent receiver, with B active during downtime", () => {
  const a = {
    name: "A", lane: "A", watchPid: 1, paused: [200],
    senders: [{ ...sender(1, [[120, 10, "a1"]]), closed: 30 },
      { ...sender(2, [[201, 1040, "a2"]]), opened: 1030 }],
    events: [event("a1", 15), event("a2", 1060, { connection: 2 })]
  };
  const b = {
    name: "B", lane: "B", paused: [], senders: [sender(1, [[200, 500, "b"]])],
    events: [event("b", 520, { name: "B" })]
  };
  const snapshot = (at, user, cumulativeCPUUsage) => ({
    at, main: { user, system: 0 }, processes: [{ pid: 7, type: "Browser", cumulativeCPUUsage, percentCPUUsage: 1 }]
  });
  const leg = {
    mode: "restart", channels: [a, b], elapsed: 8000,
    frames: [1999, 2000, 2020].map(time => ({ time, rendered: time + 1, stageMs: 1 })),
    begin: snapshot(0, 0, 0), end: snapshot(6000, 800000, 0.8)
  };
  const result = summarizeLeg(leg, plan);
  assert.equal(result.rendered, 2);
  assert.equal(result.skippedSlots, 358);
  assert.equal(result.cpu.mainSeconds, 0.8);
  assert.equal(result.cpu.totalSeconds, 0.8);
  assert.deepEqual(result.channels[0].connections, [1, 2]);
  assert.deepEqual(result.restart, { before: 1, after: 1, receiverGapMs: 1045, stoppedMs: 1000,
    firstWriteToRecoveryMs: 20, bNoticesWhileStopped: 1 });
  a.events.pop();
  leg.end.processes[0].cumulativeCPUUsage = undefined;
  const missing = summarizeLeg(leg, plan);
  assert.equal(missing.restart.firstWriteToRecoveryMs, null);
  assert.equal(missing.restart.after, 0);
  assert.equal(missing.cpu.totalSeconds, null);
});

test("split 180 seconds into half-open 30-second windows and exclude warm-up writes", () => {
  const slots = [119, 120, 1919, 1920, 10919];
  const log = {
    name: "A", lane: "A", paused: [],
    senders: [sender(1, slots.map(slot => [slot, slot, String(slot)]))],
    events: slots.filter(s => s !== 1920).map(slot => event(String(slot), slot + 1))
  };
  const cpu = { at: 0, main: { user: 0, system: 0 }, processes: [] };
  const leg = {
    mode: "send", channels: [log], elapsed: 182000, begin: cpu, end: cpu,
    frames: slots.map(slot => ({
      slot, time: slot / 60 * 1000, stageMs: 2, poseMs: 1, rendered: slot + 2,
      inFlight: 1, returnedAt: slot, checkedAt: slot, queuedAt: slot, arrivedAt: slot
    }))
  };
  const result = summarizeLeg(leg, { ...plan, measureMs: 180000 });
  const windows = result.channels[0].windows;
  assert.deepEqual(windows.map(w => w.sent), [2, 1, 0, 0, 0, 1]);
  assert.deepEqual(windows.map(w => w.received), [2, 0, 0, 0, 0, 1]);
  assert.equal(windows[1].missing, 1);
  assert.equal(windows[1].writeToNoticeMs, null);
  assert.equal(windows[5].startSecond, 150);
  assert.equal(result.returnedBeforeCheck, 4);
  const middle = summarizeLeg({
    ...leg, begin: { ...cpu, utc: "2026-12-18T04:00:00.000Z" },
    elapsed: 62000, frames: leg.frames.slice(0, -1)
  }, { ...plan, measureMs: 60000 }).channels[0].middle30s;
  assert.equal(middle.startSecond, 15);
  assert.equal(middle.approximateEndUtc, "2026-12-18T04:00:45.000Z");
  assert.equal(middle.rendered, 2);
  assert.equal(middle.sent, 2);
  assert.equal(middle.received, 1);
});
