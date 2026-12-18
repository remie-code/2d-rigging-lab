import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual as same } from "node:util";
import { until } from "../../../player-stage-phase3/stage/w3-player.mjs";
import { button, displayed } from "../../../player-stage-phase3/stage/w4-dual-common.mjs";
import { bounded, coverage, guard, scope } from "../observe/common.mjs";
import { receiver, size } from "../observe/monitor.mjs";
import { check } from "../runtime/guard.mjs";
import { inputReady, ownerPid } from "../runtime/scenario.mjs";
import { withInput } from "./feed.mjs";

export const query = (control, read) => bounded(() => control.evaluate(read));
export const waitForDisplay = (control, model) => bounded(() => displayed(control, model), 70000);

export function changed(a, b) {
  check(a.width === b.width && a.height === b.height &&
    a.bytes.length === a.width * a.height * 4 && b.bytes.length === a.bytes.length);
  let count = 0;
  for (let i = 0; i < a.bytes.length; i += 4) {
    if ((a.bytes[i + 3] || b.bytes[i + 3]) && a.bytes.readUInt32LE(i) !== b.bytes.readUInt32LE(i)) count++;
  }
  check(count > 0);
  return count;
}

// Neither the captured window image nor the parameters leave this process.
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

export function savedProfile(profile, id) {
  check(profile.profileMode === "saved" && profile.activeProfileId === id &&
    !!id && !profile.temporaryDefaultsActive);
  return profile.threeDCalibration;
}

export function liveProgress(samples, expectedSlots) {
  check(samples.length === 3 && Array.isArray(expectedSlots) && expectedSlots.length > 0);
  const summaries = samples.map(({ packets, frame, render, mapping }, i) => {
    check(mapping.status === "ready" && mapping.profileStatus.kind === "restored" &&
      mapping.runtimeExport.packageRevision === 2242 && mapping.enabledSlotCount > 0 &&
      mapping.mappedSlotCount > 0 && same(mapping.slots, expectedSlots));
    const values = Object.values(frame.parameterValues);
    check(values.length > 0 && values.every(Number.isFinite));
    const summary = {
      packets, values: values.length, sequence: frame.sequence,
      renders: render.renderCount, live: render.liveFrameMessageCount
    };
    check(Object.values(summary).every(n => Number.isSafeInteger(n) && n > 0));
    if (i) {
      const previous = samples[i - 1];
      check(packets > previous.packets && frame.sequence > previous.frame.sequence &&
        !same(frame.parameterValues, previous.frame.parameterValues));
    }
    return summary;
  });
  check(summaries[2].live > summaries[0].live && summaries[2].renders > summaries[0].renders);
  const { enabledSlotCount, mappedSlotCount } = samples[0].mapping;
  return { summaries, enabledSlotCount, mappedSlotCount };
}

async function calibrate(control, profileId, restart) {
  const status = () => query(control, () => window.runtimePlayer.inputProfile.getStatus());
  const ready = async () => {
    const cal = savedProfile(await status(), profileId);
    check(cal?.profileId === profileId && cal.phase !== "read-failed");
    return cal.tracking === "tracked" && cal.canLookForward && cal;
  };
  let cal = await until(ready, "3D tracking");
  if (!restart) {
    check(cal.phase === "uncalibrated" && !cal.valid);
    for (let attempt = 0; attempt < 3; attempt++) {
      await button(control, (attempt ? "Retry " : "") + "3D Look Forward").click();
      cal = await until(async () => {
        const value = savedProfile(await status(), profileId);
        check(value?.profileId === profileId);
        return ["ready", "failed"].includes(value.phase) && value;
      }, "3D calibration");
      if (cal.phase === "ready") break;
      await until(ready, "3D retry");
    }
  }
  check(cal.valid && cal.phase === "ready" && cal.revision > 0);
  return { restored: restart, revision: cal.revision };
}

async function observe({ stream, io, session, plan, feed, index, restart, expectedSlots }) {
  const { control, app } = session;
  const label = ["initial", "three", "returned"][index];
  const model = index === 1 ? plan.three : plan.trackingHost.model;
  const view = await waitForDisplay(control, model);
  check(same(view, plan.trackingHost.framing[model.modelId]));
  await io.outputs(session);
  const pid = ownerPid(await io.children(session), model.kind);
  const calibration = index === 1 ? await calibrate(control, plan.profile, restart) : null;
  if (calibration) feed.motion();
  else await query(control, () => window.runtimePlayer.stageView.focusStage().then(() => true));
  await delay(1200);
  const samples = [], spoutChanges = [], stageChanges = [];
  let lastStage, lastSpout;
  for (let i = 0; i < 3; i++) {
    const packets = await feed.inspect();
    const tag = label + "-" + i;
    const row = i === 0 ? await stream.capture(tag, index) : await stream.request("frame", tag);
    check(row.connection === index + 1 && !row.zero);
    const spout = { ...size, bytes: stream.read(row.file) };
    coverage(spout.bytes, size);
    if (lastSpout) spoutChanges.push(changed(lastSpout, spout));
    lastSpout = spout;
    const profile = await query(control, () => window.runtimePlayer.inputProfile.getStatus());
    const cal = savedProfile(profile, plan.profile);
    if (calibration) {
      check(cal?.valid && cal.phase === "ready" && cal.profileId === plan.profile &&
        cal.revision === calibration.revision && cal.tracking === "tracked");
      if (i) check(packets > samples.at(-1));
      samples.push(packets);
    } else {
      const sample = await query(control, async () => {
        const api = window.runtimePlayer;
        return { mapping: await api.modelMapping.getStatus(), frame: await api.liveParameters.getLatestFrame(),
          render: await api.stageView.getRenderMetrics() };
      });
      samples.push({ packets, ...sample });
      const stage = await captureStage(app);
      if (lastStage) stageChanges.push(changed(lastStage, stage));
      lastStage = stage;
    }
    if (i < 2) await delay(450);
  }
  await io.outputs(session);
  check(ownerPid(await io.children(session), model.kind) === pid);
  if (calibration) return { calibration, samples, spoutChanges };
  return { ...liveProgress(samples, expectedSlots), mappingMatchesInitial: true, stageChanges, spoutChanges };
}

export async function runReplay({ io, dir, slot, plan, restart, excludedPorts }) {
  return guard("recorded input", async () => {
    check(scope(slot, dir).restart === restart);
    const stream = await receiver(slot, dir);
    const record = summary => io.record("replay", { restart, ...summary });
    try {
      await io.player("trackingHost", async session => {
        check(session.slot === slot && session.role === "trackingHost");
        const idle = await query(session.control, async () => {
          const api = window.runtimePlayer;
          return { input: await api.input.getStatus(), profile: await api.inputProfile.getStatus(),
            mapping: await api.modelMapping.getStatus() };
        });
        check(inputReady(idle, plan.profile, "2d"));
        const result = await withInput(session, excludedPorts, async feed => {
          const test = index => observe({ stream, io, session, plan, feed, index, restart,
            expectedSlots: idle.mapping.slots });
          record({ initial: await test(0) });
          feed.front();
          await io.switchModel(session, "3d");
          record({ three: await test(1) });
          await io.switchModel(session, "2d");
          record({ returned: await test(2) });
        });
        record({ ...result, disconnected: true });
      });
    } finally {
      try { await stream.request("absent", "host-off"); }
      finally { await stream.stop(); }
    }
    record({ released: true });
  });
}
