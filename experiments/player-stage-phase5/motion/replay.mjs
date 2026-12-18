import { setTimeout as wait } from "node:timers/promises";
import { isDeepStrictEqual as same } from "node:util";
import { until } from "../../player-stage-phase3/stage/w3-player.mjs";
import { bounded, coverage, guard } from "../../player-stage-phase4/verify/observe/common.mjs";
import { check } from "../../player-stage-phase4/verify/runtime/guard.mjs";
import { inputReady, ownerPid } from "../../player-stage-phase4/verify/runtime/scenario.mjs";
import { changed, liveProgress, query, savedProfile } from "../../player-stage-phase4/verify/input/replay.mjs";
import { size } from "../runtime/monitor.mjs";
import { duration, validatePorts, waitUntil, withInput } from "./feed.mjs";
import { finishTiming, deltas } from "./replay-timing.mjs";

// Only the Stage preload can read the current live parameters in Phase 5.
function stage(session) {
  const pages = session.app.windows().filter(page => !page.isClosed() && page.url().endsWith("/stage/index.html"));
  check(pages.length === 1);
  return pages[0];
}

async function captureStage(app) {
  const image = await bounded(() => app.evaluate(async ({ BrowserWindow }) => {
    const wins = BrowserWindow.getAllWindows().filter(w => w.webContents.getURL().endsWith("/stage/index.html"));
    if (wins.length !== 1 || !wins[0].isVisible()) return null;
    const frame = await wins[0].webContents.capturePage();
    if (frame.isEmpty()) return null;
    return { ...frame.getSize(), pixels: frame.toBitmap().toString("base64") };
  }));
  check(image);
  return { width: image.width, height: image.height, bytes: Buffer.from(image.pixels, "base64") };
}

const profileOf = control => query(control, () => window.runtimePlayer.inputProfile.getStatus());
const mappingOf = page => query(page, () => window.runtimePlayer.modelMapping.getStatus());

const firstMapping = new WeakMap();

export function savedMapping(initial, packageId) {
  const docs = [...initial].filter(([name]) => name.includes("/model-mapping-profiles/"))
    .map(([, bytes]) => JSON.parse(bytes));
  const matches = docs.filter(doc => doc.exportIdentity.packageId === packageId &&
    doc.exportIdentity.packageRevision === 2242);
  check(docs.length === 13 && matches.length === 1 && matches[0].slots.length === 16);
  return matches[0];
}

export function verifyMapping(mapping, saved, reference) {
  const { slots, enabledSlotCount, mappedSlotCount, missingSlotCount, runtimeExport, profileStatus } = mapping;
  check(mapping.status === "ready" && profileStatus.kind === "restored" &&
    runtimeExport.packageId === saved.exportIdentity.packageId && runtimeExport.packageRevision === 2242 &&
    enabledSlotCount === 18 && mappedSlotCount === 18 && missingSlotCount === 0 &&
    profileStatus.warningMessages.length === 0 && slots.length === 18 &&
    new Set(slots.map(row => row.slotId)).size === 18 && slots.every(row =>
      row.enabled && row.status === "mapped" && !!row.target?.parameterId && !row.warningMessages.length));
  const ids = new Set();
  for (const old of saved.slots) {
    const live = slots.find(row => row.slotId === old.slotId);
    check(live && live.target.parameterId === old.target?.parameterId &&
      live.enabled === old.enabled && live.invert === old.invert && live.strength === old.strength);
    for (const key of ["smoothing", "bodyRotationStrength", "bodyPositionStrength", "bodyRotationInvert", "bodyPositionInvert"]) {
      if (old[key] !== undefined) check(live[key] === old[key]);
    }
    ids.add(old.slotId);
  }
  const automatic = slots.filter(row => !ids.has(row.slotId)).map(row => row.slotId).sort();
  check(ids.size === 16 && new Set(saved.slots.map(row => row.target.parameterId)).size === 16 &&
    same(automatic, ["body-y", "eye-smile"]) && (!reference || same(reference, slots)));
  return { revision: 2242, enabledSlotCount, mappedSlotCount, missingSlotCount, savedSlots: ids.size,
    autoSlots: slots.length - ids.size, restored: true, warnings: 0, matchesReference: !!reference };
}

export async function calibrate(control, profileId, restart, baseline) {
  const current = async () => {
    const cal = savedProfile(await profileOf(control), profileId);
    check(cal?.profileId === profileId && cal.phase !== "read-failed");
    return cal;
  };
  const ready = async () => {
    const cal = await current();
    return cal.tracking === "tracked" && cal.canLookForward && cal;
  };
  let cal = await until(ready, "3D tracking");
  if (!restart) {
    check(!cal.valid && cal.phase === "uncalibrated");
    for (let attempt = 0; attempt < 3; attempt++) {
      const request = { kind: "3d", profileId, generation: cal.generation };
      const result = await bounded(() => control.evaluate(({ baseline, request }) => {
        const api = window.runtimePlayer.inputProfile;
        return baseline ? api.lookForward() : api.lookForward(request);
      }, { baseline, request }));
      check(!result.superseded);
      cal = await current();
      if (result.result === "ok") break;
      check(cal.phase === "failed" && !cal.valid);
      cal = await until(ready, "3D retry");
    }
  }
  check(cal.valid && cal.phase === "ready" && cal.revision > 0);
  return { restored: restart, revision: cal.revision };
}

function checkReference(cal, calibration, profile) {
  if (!calibration) return check(!cal);
  check(cal?.valid && cal.phase === "ready" && cal.profileId === profile &&
    cal.revision === calibration.revision && cal.tracking === "tracked");
}

async function inspectImages({ io, stream, feed, session, plan, index, calibration, slots, saved }) {
  const { control, app } = session;
  const samples = [], spoutChanges = [], stageChanges = [];
  let lastStage, lastSpout;
  const settings = calibration ? null : await io.settings(session);
  try {
    for (let i = 0; i < 3; i++) {
      const packets = await feed.inspect();
      const tag = ["initial", "three", "returned"][index] + "-" + i;
      const row = i === 0 ? await stream.capture(tag, index) : await stream.request("frame", tag);
      check(row.connection === index + 1 && !row.zero);
      const spout = { ...size, bytes: stream.read(row.file) };
      coverage(spout.bytes, size);
      if (lastSpout) spoutChanges.push(changed(lastSpout, spout));
      lastSpout = spout;
      checkReference(savedProfile(await profileOf(control), plan.profile), calibration, plan.profile);
      if (calibration) {
        if (i) check(packets > samples.at(-1));
        samples.push(packets);
      } else {
        const mapping = await mappingOf(settings);
        verifyMapping(mapping, saved, slots);
        const frame = await query(stage(session), () => window.runtimePlayerStage.liveParameters.getLatestFrame());
        const render = await query(control, () => window.runtimePlayer.stageView.getRenderMetrics());
        samples.push({ packets, mapping, frame, render });
        const local = await captureStage(app);
        if (lastStage) stageChanges.push(changed(lastStage, local));
        lastStage = local;
      }
      if (i < 2) await wait(450);
    }
  } finally {
    if (settings) await io.closeSettings(session);
  }
  if (calibration) return { calibration, samples, spoutChanges };
  return { ...liveProgress(samples, slots), mapping: verifyMapping(samples[0].mapping, saved, slots),
    mappingMatchesInitial: true, stageChanges, spoutChanges };
}

async function liveClock(session) {
  const page = stage(session);
  let best;
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    const at = await query(page, () => performance.now());
    const end = performance.now();
    const uncertaintyMs = (end - start) / 2;
    if (!best || best.uncertaintyMs > uncertaintyMs) best = { offset: at - (start + end) / 2, uncertaintyMs };
  }
  check(best.uncertaintyMs <= 10);
  return best;
}

async function startLive(session, clock, zero) {
  await bounded(() => stage(session).evaluate(({ start, end }) => {
    if (performance.now() >= start) throw Error("Missed live probe start");
    const data = { count: 0, gap: 0, last: start };
    const dispose = window.runtimePlayerStage.liveParameters.onFrame(() => {
      const at = performance.now();
      if (at < start || at >= end) return;
      data.gap = Math.max(data.gap, at - data.last);
      data.last = at;
      data.count++;
    });
    window.readReplayLive = () => {
      dispose();
      delete window.readReplayLive;
      return { count: data.count, maxGapMs: Math.max(data.gap, end - data.last) };
    };
  }, { start: zero + clock.offset, end: zero + clock.offset + duration }));
}

async function counters(io, session, index, target) {
  async function snapshot(read) {
    const startMs = performance.now() - target;
    const value = await read();
    return { startMs, endMs: performance.now() - target, value };
  }
  const [partner, local] = await Promise.all([
    snapshot(() => io.partnerSample()),
    index === 0 && snapshot(() => query(session.control, async () => {
      const m = await window.runtimePlayer.stageView.getRenderMetrics();
      return { frames: m.liveFrameMessageCount, renders: m.renderCount };
    }))
  ]);
  return { partner, local };
}

const cpuSteps = new Set(["prepare", "sync", "lead", "tree", "counter", "sample", "timeout", "exit", "parse", "owners", "summary"]);
const inputSteps = new Set(["warmup", "initial-drain", "late-start", "send", "overflow", "offset", "final-drain", "count"]);
const timingSteps = new Set(["start-lag", "end-lag"]);
const markerSteps = new Set(["setup", "owners", "receiver", "clock", "live-start", "start", "start-lag",
  "end-snapshot", "partner", "local", "live-read", "live-count", "end-mark", "trace"]);

// Preserve only the first failing branch. Cancelling its siblings and
// shutting down the timer can otherwise obscure the original failure.
export function failureCode(branch, error) {
  if (branch === "cpu") return "replay-cpu-" + (cpuSteps.has(error?.cpuStep) ? error.cpuStep : "unknown");
  if (branch === "input") return "replay-input-" + (inputSteps.has(error?.inputStep) ? error.inputStep : "unknown");
  const step = markerSteps.has(branch) ? branch : "unknown";
  return "replay-timing-" + step + (timingSteps.has(error?.timingStep) ? "-" + error.timingStep : "");
}

export async function firstFailure(jobs, output = code => console.error(code)) {
  let failed = false;
  return Promise.all(jobs.map(async ([branch, action]) => {
    try { return await action(); }
    catch (error) {
      if (!failed) {
        failed = true;
        output(failureCode(typeof branch === "function" ? branch() : branch, error));
      }
      throw Error("Replay observation failed");
    }
  }));
}

async function timed({ io, stream, feed, session, partner, index, prepareCpu }) {
  const [timer] = await firstFailure([["cpu", () => prepareCpu({ io, player: session, partner })]]);
  const stop = new AbortController();
  let step = "setup";
  try {
    const [clock] = await firstFailure([[() => step, async () => {
      step = "owners";
      await feed.owners();
      step = "receiver";
      await feed.inspect();
      step = "clock";
      return index === 0 ? liveClock(session) : null;
    }]]);
    const zero = performance.now() + 250;
    const markers = async () => {
      step = "live-start";
      if (clock) await startLive(session, clock, zero);
      await waitUntil(zero, stop.signal);
      step = "start";
      const [before, startLagMs] = await Promise.all([
        counters(io, session, index, zero),
        stream.request("mark", "start" + index).then(() => performance.now() - zero)
      ]);
      step = "start-lag";
      check(startLagMs >= 0 && startLagMs <= 100);
      await waitUntil(zero + duration, stop.signal);
      step = "end-snapshot";
      const after = await counters(io, session, index, zero + duration);
      step = "partner";
      const partnerStats = { ...deltas(before.partner, after.partner),
        cumulativeMaxSocketGapMs: after.partner.value.largestGapMs };
      if (clock) await waitUntil(zero + duration + clock.uncertaintyMs, stop.signal);
      let local = null;
      if (clock) {
        step = "local";
        const counts = deltas(before.local, after.local);
        step = "live-read";
        const arrival = await query(stage(session), () => window.readReplayLive());
        step = "live-count";
        check(arrival.count > 0);
        local = { ...counts, clockUncertaintyMs: clock.uncertaintyMs, arrival };
      }
      step = "end-mark";
      await waitUntil(zero + duration + startLagMs + 250, stop.signal);
      await stream.request("mark", "end" + index);
      return { startLagMs, partner: partnerStats, local };
    };
    const [cpu, input, readings] = await firstFailure([
      ["cpu", () => timer.measure(zero)], ["input", () => feed.measure(zero)], [() => step, markers]
    ]);
    return { cpu, input, ...readings };
  } finally {
    stop.abort();
    await timer.close();
  }
}

export async function minimized(io, session, partner, action) {
  try {
    await io.minimize(partner, true);
    await io.minimize(session, true);
    const summary = await action();
    await io.assertMinimized(session, true);
    await io.assertMinimized(partner, true);
    return summary;
  } finally {
    try { await io.minimize(session, false); }
    finally { await io.minimize(partner, false); }
  }
}

async function observe(ctx, index) {
  const { io, session, plan, feed, restart, baseline, partner, pids, record } = ctx;
  const { control } = session;
  const model = index === 1 ? plan.three : plan.trackingHost.model;
  const expected = plan.trackingHost.framing[model.modelId];
  check(same(await io.view(control, model), expected));
  await io.outputs(session);
  const pid = ownerPid(await io.children(session), model.kind);
  check(!pids.includes(pid));
  pids.push(pid);
  const calibration = index === 1 ? await calibrate(control, plan.profile, restart, baseline) : null;
  if (calibration) feed.motion();
  else await query(control, () => window.runtimePlayer.stageView.focusStage().then(() => true));
  await wait(1200);
  const images = await inspectImages({ ...ctx, index, calibration });
  record({ index, images });
  if (index < 2) {
    const summary = await minimized(io, session, partner, async () => {
      await wait(5500);
      return timed({ ...ctx, index });
    });
    record({ index, minimized: true, ...summary });
  }
  await feed.inspect();
  checkReference(savedProfile(await profileOf(control), plan.profile), calibration, plan.profile);
  check(same(await io.view(control, model), expected));
  await io.outputs(session);
  check(ownerPid(await io.children(session), model.kind) === pid);
  await feed.owners();
}

export async function runReplay({ io, dir, slot, plan, initial, restart, excludedPorts, receivePort, partner, baseline }) {
  return guard("recorded input", async () => {
    check(typeof restart === "boolean" && typeof baseline === "boolean" &&
      io.scope(slot, dir).restart === restart && partner.role === "autonomousHost" &&
      slot !== partner.slot && io.scope(partner.slot, dir).restart === restart);
    validatePorts(receivePort, excludedPorts);
    const saved = savedMapping(initial, plan.trackingHost.model.packageId);
    check(firstMapping.has(initial) === restart);
    const { prepareCpu } = await import("./cpu.mjs");
    const stream = await io.receiver(slot, dir);
    const pids = [];
    const record = summary => io.record("replay", { baseline, restart, ...summary });
    try {
      await io.player("trackingHost", async session => {
        check(session.slot === slot && session.role === "trackingHost" && partner.pid !== session.pid);
        const { control } = session;
        const page = await io.settings(session);
        let mapping;
        try {
          const input = await query(control, () => window.runtimePlayer.input.getStatus());
          const profile = await profileOf(control);
          mapping = await mappingOf(page);
          check(inputReady({ input, profile, mapping }, plan.profile, "2d"));
          record({ mapping: verifyMapping(mapping, saved, firstMapping.get(initial)) });
          if (!restart) firstMapping.set(initial, mapping.slots);
        } finally { await io.closeSettings(session); }
        const result = await withInput({ session, io, baseline, excludedPorts, receivePort }, async feed => {
          const ctx = { io, session, plan, feed, partner, stream, baseline, restart, record, pids, prepareCpu, saved, slots: mapping.slots };
          await observe(ctx, 0);
          feed.front();
          await io.switchModel(session, "3d");
          await observe(ctx, 1);
          await io.switchModel(session, "2d");
          await observe(ctx, 2);
        });
        record({ ...result, disconnected: true });
      });
    } finally {
      try { await stream.request("absent", "host-off"); }
      finally { await stream.stop(); }
    }
    const [timing] = await firstFailure([["trace", () => finishTiming(stream, dir, pids)]]);
    record({ timing, ownersVerified: true, released: true });
  });
}
