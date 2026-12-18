// CPU-only synthetic fixtures. Never start a Player, a receiver or a UDP socket.
import test from "node:test";
import assert from "node:assert/strict";
import { digest } from "../../player-stage-phase4/verify/runtime/guard.mjs";
import { summaryLine } from "../../player-stage-phase4/verify/runtime/run.mjs";
import { preferences } from "../runtime/guard.mjs";
import { connectReceiver, playWindow, section, sourceOwner, validatePorts } from "./feed.mjs";
import { analyzeWindow, deltas, interval } from "./replay-timing.mjs";
import { calibrate, failureCode, firstFailure, minimized, runReplay, savedMapping, verifyMapping } from "./replay.mjs";

const port = 53123, excluded = [17308, 17309, 17310, 49983, 53000, 53001, 53002];

test("only the first failure is reported, using fixed codes without raw data or shutdown errors", async () => {
  const codes = [];
  let cancel;
  const secondary = new Promise((_, reject) => { cancel = reject; });
  await assert.rejects(firstFailure([
    ["cpu", () => secondary],
    ["input", () => { throw Object.assign(Error("private"), { inputStep: "final-drain" }); }],
    [() => "partner", () => { throw Error("private"); }]
  ], code => codes.push(code)), /Replay observation failed/);
  cancel(Object.assign(Error("private"), { cpuStep: "exit" }));
  await Promise.resolve();
  assert.deepEqual(codes, ["replay-input-final-drain"]);
  assert.equal(failureCode("cpu", { cpuStep: "tree" }), "replay-cpu-tree");
  assert.equal(failureCode("cpu", { cpuStep: "private" }), "replay-cpu-unknown");
  assert.equal(failureCode("input", { inputStep: "private" }), "replay-input-unknown");
  assert.equal(failureCode("private", { timingStep: "private" }), "replay-timing-unknown");
  assert.equal(failureCode("local", { timingStep: "end-lag" }), "replay-timing-local-end-lag");
  assert.deepEqual(await firstFailure([["cpu", () => 1], ["input", () => 2], [() => "local", () => 3]]), [1, 2, 3]);
});

test("replay requires a fresh dedicated UDP port plus both Browser ports and Channel", async () => {
  validatePorts(port, excluded);
  for (const p of [...excluded, 50999, 65536, 53005.1]) assert.throws(() => validatePorts(p, excluded));
  for (let i = 0; i < excluded.length; i++) assert.throws(() => validatePorts(port, excluded.toSpliced(i, 1)));
  const table = "UDP  127.0.0.1:53123 *:*  19\r\nUDP  0.0.0.0:53124 *:*  20\r\n";
  assert(sourceOwner(table, port, 19));
  assert(!sourceOwner(table, port, 20));
  assert(!sourceOwner(table, port + 1, 20));
  assert(!sourceOwner(table + table, port, 19));
  let receiver = false;
  const io = { scope: () => ({ restart: true }), receiver: () => { receiver = true; } };
  await assert.rejects(runReplay({ io, slot: "a", partner: { role: "autonomousHost", slot: "b" }, restart: true,
    baseline: false, receivePort: 49983, excludedPorts: excluded }));
  assert(!receiver);
});

function fakePage(runtimePlayer) {
  return { async evaluate(callback, payload) {
    assert(!("window" in globalThis));
    globalThis.window = { runtimePlayer };
    try { return await callback(payload); }
    finally { delete globalThis.window; }
  } };
}

test("legacy needs the explicit isolated port, new control requires a checked saved preference and no argument", async () => {
  const requests = [];
  const input = { connect(...args) { requests.push(args); } };
  const saved = { saveState: "saved", preferences: preferences(port) };
  const run = (baseline, prefs, target = port) => connectReceiver(fakePage({
    input, inputPreferences: { getStatus: () => prefs }
  }), target, baseline, excluded);
  await run(true);
  await run(false, saved);
  await assert.rejects(run(true, null, 49983));
  await assert.rejects(run(false, { ...saved, saveState: "read-error" }));
  for (const change of [{ autoReceive: true }, { iphoneHost: "device" }, { receivePort: 49983 }, { motionMirror: false }]) {
    await assert.rejects(run(false, { ...saved, preferences: { ...saved.preferences, ...change } }));
  }
  assert.deepEqual(requests, [[{ receivePort: port }], []]);
});

test("recording 7 is exactly 1800 datagrams in [0, 30000) and uses recorded offsets", async () => {
  const frames = Array.from({ length: 1801 }, (_, i) => ({
    raw: Buffer.from(String(i)).toString("base64"), ms: Math.round(i * 1000 / 60)
  }));
  const bytes = Buffer.from(JSON.stringify({ frames }));
  const packets = section(bytes, digest(bytes), 0, 30000);
  assert.throws(() => section(bytes, "wrong", 0, 30000));
  const sent = [];
  const precise = [];
  let clock = 0;
  const result = await playWindow(packets, 141, data => { sent.push([Number(data), clock]); },
    (target, lastPacket) => {
      if (lastPacket) precise.push(target);
      clock = target + Number(target === 158) * 3;
    }, () => clock);
  assert.deepEqual(precise, [30124]);
  assert.equal(sent.length, 1800);
  assert.equal(clock, 30141);
  assert.deepEqual(sent[1], [1, 161]);
  assert.deepEqual(sent.at(-1), [1799, 30124]);
  assert.equal(result.worstLateMs, 3);
  assert.equal(result.maxGapMs, 20);
  await assert.rejects(playWindow(packets.slice(1), 0, () => assert.fail()));
  await assert.rejects(playWindow(packets, 0, () => {}, target => { clock = target + 17; }, () => clock));
  await assert.rejects(playWindow(packets, 0, () => {}, target => { clock = target === 0 ? 105 : target; }, () => clock));
});

test("r2242 restores the same 16 targets and controls, plus both automatically mapped slots", () => {
  const slots = Array.from({ length: 16 }, (_, i) => ({ slotId: "id" + i, target: { parameterId: "p" + i },
    enabled: true, invert: false, strength: i / 16, bodyRotationStrength: 0.6, smoothing: 0.8 }));
  const initial = new Map(Array.from({ length: 13 }, (_, i) => ["slots/a/model-mapping-profiles/" + i,
    JSON.stringify({ slots, exportIdentity: { packageId: "a", packageRevision: i === 12 ? 2242 : i } })]));
  const saved = savedMapping(initial, "a");
  assert.throws(() => savedMapping(initial, "b"));
  const mapping = {
    status: "ready", runtimeExport: { packageId: "a", packageRevision: 2242 },
    profileStatus: { kind: "restored", warningMessages: [] },
    slots: [...slots, ...["body-y", "eye-smile"].map(slotId => ({ slotId, target: { parameterId: slotId } }))]
      .map(item => ({ ...item, status: "mapped", enabled: true, warningMessages: [] })),
    enabledSlotCount: 18, mappedSlotCount: 18, missingSlotCount: 0
  };
  const result = verifyMapping(mapping, saved, structuredClone(mapping.slots));
  assert.equal(result.savedSlots, 16);
  assert.equal(result.autoSlots, 2);
  assert(!summaryLine("replay", result).includes("parameterId"));
  for (const mutate of [
    m => m.slots[1].strength++, m => m.slots[0].smoothing++, m => m.slots[0].bodyRotationStrength++,
    m => { m.slots[0].target.parameterId = "wrong"; }, m => { m.slots[0].invert = true; },
    m => { m.slots.at(-1).slotId = "not-auto"; }, m => { m.slots.at(-1).target.parameterId = "changed"; },
    m => m.slots[2].warningMessages.push("warning"), m => { m.profileStatus.kind = "stale"; },
    m => m.profileStatus.warningMessages.push("warning"), m => m.enabledSlotCount--, m => m.mappedSlotCount--
  ]) {
    const copy = structuredClone(mapping);
    mutate(copy);
    assert.throws(() => verifyMapping(copy, saved, mapping.slots));
  }
});

test("only first launch captures a reference, guarded by profile and generation in the candidate", async () => {
  for (const baseline of [true, false]) {
    const cal = { profileId: "saved", generation: 8, phase: "uncalibrated", tracking: "tracked",
      valid: false, canLookForward: true, revision: 0 };
    const calls = [];
    const page = fakePage({ inputProfile: {
      getStatus: () => ({ activeProfileId: "saved", profileMode: "saved", threeDCalibration: { ...cal } }),
      lookForward(...args) {
        calls.push(args);
        Object.assign(cal, { valid: true, revision: 1, phase: "ready" });
        return { result: "ok" };
      }
    } });
    assert.deepEqual(await calibrate(page, "saved", false, baseline), { restored: false, revision: 1 });
    assert.deepEqual(await calibrate(page, "saved", true, baseline), { restored: true, revision: 1 });
    assert.deepEqual(calls, [baseline ? [] : [{ kind: "3d", profileId: "saved", generation: 8 }]]);
    await assert.rejects(calibrate(page, "different", true, baseline));
    cal.phase = "read-failed";
    await assert.rejects(calibrate(page, "saved", true, baseline));
    assert.equal(calls.length, 1);
  }
});

test("both windows restored after a failed observation, both must stay minimized for success", async () => {
  const calls = [], io = {
    minimize(session, enabled) { calls.push([session, enabled]); },
    assertMinimized(session, enabled) { calls.push(["checked", session, enabled]); }
  };
  const enter = [["partner", true], ["player", true]], leave = [["player", false], ["partner", false]];
  await assert.rejects(minimized(io, "player", "partner", () => { throw Error("test"); }));
  assert.deepEqual(calls.splice(0), [...enter, ...leave]);
  await minimized(io, "player", "partner", () => true);
  assert.deepEqual(calls, [...enter, ["checked", "player", true], ["checked", "partner", true], ...leave]);
  const a = { frames: 10, renders: 9 }, b = { frames: 1810, renders: 909 };
  assert.equal(interval(a, b, 30000).renderFps, 30);
  assert.throws(() => interval(a, { ...b, renders: 9 }, 30000));
  assert.throws(() => interval(a, { ...b, frames: 10 }, 30000));
});

test("counter snapshots must start within the intended window boundary and complete within 100ms", () => {
  const a = { startMs: 0, endMs: 16, value: { frames: 10, renders: 10 } };
  const b = { startMs: 1, endMs: 7, value: { frames: 1810, renders: 1750 } };
  assert.equal(deltas(a, b).elapsedMs, 29996);
  assert.deepEqual(deltas(a, b).endReadMs, [1, 7]);
  assert.throws(() => deltas({ ...a, startMs: -250 }, b));
  assert.throws(() => deltas(a, { ...b, endMs: 101 }));
});

function traces(index) {
  const connection = index + 1;
  const row = (type, qpcTicks, extra) => ({ connection, type, qpcFrequency: 1000, qpcTicks, ...extra });
  const frame = (tick, frame, sample) => row("frame", tick, { frame, changed: true, zero: false, sample });
  const rows = [
    frame(10, 1, "a"), row("mark", 20, { label: "start" + index }), frame(22, 2, "b"),
    frame(25, 4, "c"), frame(30021, 5, "d"), row("mark", 30200, { label: "end" + index })
  ];
  const csv = (header, entries) => ["qpcTicks,qpcFrequency," + header,
    ...entries.map(([t, ...values]) => [t, 1000, ...values].join(","))].join("\n");
  return {
    index, pid: 21, rows,
    pollsCsv: csv("connection,frame", [10, 22, 23, 25, 30021].map((tick, i) => [tick, connection, i + 1])),
    senderCsv: csv("sequence,dropped", [9, 21, 24, 30020].map((tick, i) => [tick, i + 1, 0])),
    renderCsv: index ? csv("outputActive,pixelWidth,pixelHeight,previewVisible",
      [8, 20, 23, 30020].map(tick => [tick, 1, 1080, 1280, 1])) : undefined
  };
}

test("QPC trace validation counts unique receiver frames on the expected sender only", () => {
  for (const index of [0, 1]) {
    const source = traces(index);
    const result = analyzeWindow(source);
    assert.equal(result.sent.count, 2);
    assert.equal(result.received.count, 2);
    assert.equal(result.duplicatePolls, 1);
    assert.equal(result.rendered?.count, index ? 2 : undefined);
    assert.equal(result.window.endTick, 30020);
    assert(!/pid/i.test(summaryLine("replay", { timing: result })));
    for (const mutate of [
      s => { s.rows[2].file = "captured"; }, s => { s.rows[3].connection++; },
      s => { s.rows[2].zero = true; }, s => { s.rows[3].changed = false; },
      s => { s.senderCsv = s.senderCsv.replace("21,1000", "23,1000"); },
      s => { s.rows.at(-1).qpcTicks = 30019; }, s => { s.rows[1].qpcFrequency = 999; }
    ]) {
      const copy = structuredClone(source);
      mutate(copy);
      assert.throws(() => analyzeWindow(copy));
    }
  }
});
