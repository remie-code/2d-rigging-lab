import assert from "node:assert/strict";
import { createHash, randomInt } from "node:crypto";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { lstat, mkdir, readFile, readdir, realpath, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { createTemporaryDefaultInputProfile } from "../../../apps/runtime-player/src/main/controllers/tracking/input-profiles/input-profile-defaults.ts";

const loopback = "127.0.0.1";
const preparations = new Map();
const digest = data => createHash("sha256").update(data).digest("hex");

async function checkPaths({ profile, slot }) {
  assert(isAbsolute(profile) && isAbsolute(slot) && basename(profile) === "data");
  assert.equal(dirname(slot), join(profile, "slots"));
  assert(/^test-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(basename(slot)));
  for (const dir of [profile, dirname(slot), slot]) {
    assert((await lstat(dir)).isDirectory() && (await realpath(dir)) === resolve(dir),
      "Expected isolated directories without links");
  }
}

// Pick explicit candidate ports above the ordinary receiver. The sender also binds
// explicitly so that even a transient OS port assignment cannot select 49983.
async function bindLocal(port) {
  for (let i = 0; i < 32; i++) {
    const candidate = port ?? randomInt(51000, 65536);
    assert(Number.isInteger(candidate) && candidate >= 51000 && candidate < 65536);
    const socket = createSocket("udp4");
    try {
      socket.bind({ port: candidate, address: loopback, exclusive: true });
      await once(socket, "listening");
      assert(socket.address().port === candidate && socket.address().address === loopback);
      return socket;
    } catch (error) {
      socket.close();
      if (port !== undefined || !["EADDRINUSE", "EACCES"].includes(error.code)) throw error;
    }
  }
  throw new Error("No isolated UDP port available");
}

async function close(socket) {
  await new Promise(resolve => socket.close(resolve));
}

export async function prepareTracking({ profile, slot }) {
  await checkPaths({ profile, slot });
  assert.equal((await readdir(slot)).length, 0, "Expected an empty test slot");
  const probe = await bindLocal();
  const port = probe.address().port;
  await close(probe);
  const profileId = "w3-" + basename(slot);
  const data = JSON.stringify({
    schemaVersion: "runtime-player-input-profiles-v1", activeProfileId: profileId,
    profiles: [{ ...createTemporaryDefaultInputProfile(), profileId, displayName: "Stage 3D test" }]
  });
  const root = join(slot, "input-profiles", "ifacialmocap");
  await mkdir(dirname(root));
  await mkdir(root);
  const file = join(root, "profiles.json");
  await writeFile(file, data, { flag: "wx" });
  preparations.set(slot, { profile, profileId, port, file, hash: digest(data) });
  return { port, profileId };
}

async function readPrivateJson(path) {
  const text = await readFile(path, "utf8");
  try { return JSON.parse(text); }
  catch { throw new Error("Invalid tracking file"); }
}

async function recording() {
  const source = new URL("../../player-tracking-recorder/recordings/1.json", import.meta.url);
  const { frames } = await readPrivateJson(source);
  return frames.filter(({ ms }) => ms >= 1000 && ms < 2150)
    .map(({ ms, raw }) => ({ ms, bytes: Buffer.from(raw, "base64") }));
}

async function sendFrames(socket, port, frames, signal, metrics) {
  assert(frames.length >= 10 && frames.length < 120);
  const start = performance.now();
  for (const { ms, bytes } of frames) {
    const due = start + ms - frames[0].ms;
    if (due > performance.now()) await delay(due - performance.now());
    if (signal.aborted) break;
    assert(bytes.length > 0 && bytes.length <= 4096);
    const now = performance.now();
    if (metrics.sent) metrics.maxSendGapMs = Math.max(metrics.maxSendGapMs, now - metrics.last);
    metrics.last = now;
    await new Promise((resolve, reject) => {
      socket.send(bytes, port, loopback, error => error ? reject(error) : resolve());
    });
    metrics.sent++;
  }
}

async function calibrate({ control, panel, port, sender, frames, profileId, record }) {
  let total = 0;
  let received = 0;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const name = attempt === 1 ? "3D Look Forward" : "Retry 3D Look Forward";
    const button = panel.getByRole("button", { name, exact: true });
    const metrics = { sent: 0, maxSendGapMs: 0, last: 0 };
    const stop = new AbortController();
    const feed = (async () => {
      // Keep feeding while the UI enables Look Forward and the user action runs.
      for (let pass = 0; pass < 2 && !stop.signal.aborted; pass++) {
        await sendFrames(sender, port, frames, stop.signal, metrics);
      }
    })();
    try {
      await Promise.all([feed, button.click({ timeout: 2200 })]);
    } finally {
      stop.abort();
      await feed;
    }
    total += metrics.sent;
    const deadline = performance.now() + 4000;
    let result;
    do {
      result = await control.evaluate(async id => {
        const { threeDCalibration: state } = await window.runtimePlayer.inputProfile.getStatus();
        if (state?.profileId !== id) return null;
        // Several conditions share one message. Keep these groups intact.
        const codes = new Map([
          ["入力が途切れたため、3Dの正面合わせを中止しました。", "gap-over-150ms-or-invalid-or-deadline"],
          ["3Dの正面合わせが時間切れになりました。", "watchdog-timeout"],
          ["正面を向いて静止し、もう一度お試しください。", "movement-or-untracked"],
          ["3Dの正面合わせを中止しました。", "cancelled"],
          ["3Dの正面設定を保存できませんでした。", "save-failed"],
          ["3Dランタイムへの入力送信に失敗しました。", "delivery-failed"]
        ]);
        const failureCode = state.phase === "failed" ? codes.get(state.message) ?? "unknown" : null;
        const { packetCount } = await window.runtimePlayer.input.getStatus();
        return { phase: state.phase, valid: state.valid, revision: state.revision, failureCode, packetCount };
      }, profileId);
      assert(result, "Calibration profile changed");
      assert(Number.isSafeInteger(result.packetCount) && result.packetCount >= received);
      if (result.phase !== "calibrating") break;
      await delay(50);
    } while (performance.now() < deadline);
    record("tracking-attempt", {
      attempt, sent: metrics.sent, maxSendGapMs: metrics.maxSendGapMs,
      received: result.packetCount - received, ...result
    });
    received = result.packetCount;
    if (result.phase === "ready" && result.valid) {
      await panel.getByText("Saved with profile", { exact: true }).waitFor({ timeout: 4000 });
      return { revision: result.revision, sent: total };
    }
    assert(result.phase === "failed" && !result.valid, "Unexpected 3D calibration state");
  }
  throw new Error("3D calibration failed after two retries");
}

export async function verifyTracking({ control, slot, profile, port, record }, loadFrames = recording) {
  const prepared = preparations.get(slot);
  assert(prepared && prepared.profile === profile && prepared.port === port, "Unknown tracking test");
  await checkPaths({ slot, profile });
  preparations.delete(slot);
  const { profileId, file, hash } = prepared;
  assert(digest(await readFile(file)) === hash);
  await control.locator("nav").getByRole("button", { name: "Input", exact: true }).click();
  const panel = control.locator('section[aria-label="3D calibration"]');
  await panel.getByText("Will save with profile", { exact: true }).waitFor({ timeout: 6000 });
  const ready = await control.evaluate(async id => {
    const { input, inputProfile } = window.runtimePlayer;
    const status = await inputProfile.getStatus();
    return status.activeProfileId === id && status.threeDCalibration?.profileId === id &&
      status.threeDCalibration.phase === "uncalibrated" && (await input.getStatus()).connectionState === "idle";
  }, profileId);
  assert(ready, "Wrong control, active input or profile");
  await control.getByLabel("Receive port", { exact: true }).fill(String(port));
  const frames = await loadFrames();
  const probe = await bindLocal(port);
  const sender = await bindLocal().finally(() => close(probe));
  try {
    const connected = await control.evaluate(async receivePort => {
      const status = await window.runtimePlayer.input.connect({ receivePort });
      return status.connectionState === "listening" && status.receivePort === receivePort && !status.iphoneHost;
    }, port);
    assert(connected, "Isolated receiver did not start");
    record("tracking-connected", { port });
    const { revision, sent } = await calibrate({ control, panel, port, sender, frames, profileId, record });
    assert(Number.isSafeInteger(revision) && revision > 0, "Missing 3D calibration");
    const saved = join(slot, "three-d-calibration", digest(profileId) + ".json");
    const value = await readPrivateJson(saved);
    assert(value.version === 1 && value.profileId === profileId &&
      ["headDeg", "positionM", "leftEyeDeg", "rightEyeDeg"].every(key =>
        ["x", "y", "z"].every(axis => Number.isFinite(value.pose?.[key]?.[axis]))));
    assert(digest(await readFile(file)) === hash, "The original input profile changed");
    record("tracking-calibrated", { sent, revision });
  } finally {
    await close(sender);
    await control.evaluate(async () => { await window.runtimePlayer.input.disconnect(); });
  }
  const retained = await control.evaluate(async id => {
    const { threeDCalibration: state } = await window.runtimePlayer.inputProfile.getStatus();
    return state?.profileId === id && state.valid && state.tracking === "offline";
  }, profileId);
  assert(retained, "Disconnect discarded 3D calibration");
  record("tracking-retained");
}
