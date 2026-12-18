import assert from "node:assert/strict";
import { createHash, randomInt } from "node:crypto";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { appendFileSync, copyFileSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { basename, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { disableOutputs, json, setup, sha, until, verifyPackage, withPlayer } from "../stage/w3-player.mjs";
import { prepareTracking } from "./w3-playback.mjs";

const build = "player-ndlaks";
const local = join(import.meta.dirname, "../stage/local");
const source = join(import.meta.dirname, "../export/local/model");
const digest = text => createHash("sha256").update(text).digest("hex");

function recording() {
  const bytes = readFileSync(new URL("../../player-tracking-recorder/recordings/1.json", import.meta.url));
  const hashes = json(join(import.meta.dirname, "../../player-3d-runtime/local/dynamics-pendulum/sources.json"));
  assert(digest(bytes) === hashes["1"]);
  const frames = JSON.parse(bytes.toString("utf8")).frames.filter(({ ms }) => ms >= 1000 && ms < 2150);
  assert(frames.length === 69);
  return frames.map(({ ms, raw }) => ({ ms: ms - frames[0].ms, bytes: Buffer.from(raw, "base64") }));
}

async function socket(receivePort, probe) {
  assert(Number.isInteger(receivePort) && receivePort >= 51000 && receivePort <= 65535);
  for (let i = 0; i < 32; i++) {
    const port = probe ? receivePort : randomInt(51000, 65536);
    if (!probe && port === receivePort) continue;
    const udp = createSocket("udp4");
    try {
      udp.bind({ port, address: "127.0.0.1", exclusive: true });
      await once(udp, "listening");
      assert(udp.address().port === port);
      return udp;
    } catch (error) {
      udp.close();
      if (probe || !["EADDRINUSE", "EACCES"].includes(error.code)) throw error;
    }
  }
  throw new Error("No isolated port");
}

// Executed only in the verified test Electron main process after the receiver
// has started. Never retain message arguments or the profile snapshot.
function installTiming({ app, BrowserWindow }, { port, slot }) {
  if (app.getPath("userData") !== slot || port < 51000 || port > 65535) throw new Error("Wrong test slot");
  const { Socket } = process.getBuiltinModule("node:dgram");
  const sockets = process._getActiveHandles().filter(item => item instanceof Socket && item.address().port === port);
  if (sockets.length !== 1) throw new Error("Expected one test receiver");
  const receiver = sockets[0];
  const target = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith("/control/index.html")).webContents;
  const original = target.send;
  let stats;
  let start, last;
  const elapsed = () => performance.now() - start;
  const before = () => { if (stats) stats.arrivals.push(elapsed()); };
  const after = () => { if (stats) stats.maxHandlerMs = Math.max(stats.maxHandlerMs, elapsed() - stats.arrivals.at(-1)); };
  receiver.prependListener("message", before);
  receiver.on("message", after);
  const timer = setInterval(() => {
    if (!stats) return;
    const now = elapsed();
    stats.maxTimerGapMs = Math.max(stats.maxTimerGapMs, now - last);
    last = now;
  }, 10);
  target.send = function(channel, ...args) {
    if (stats && channel === "runtime-player:input-profile:status-changed") {
      const phase = args[0]?.threeDCalibration?.phase;
      if (phase === "calibrating" && stats.begin === null) stats.begin = elapsed();
      if (stats.begin !== null && stats.end === null && ["ready", "failed"].includes(phase)) stats.end = elapsed();
    }
    return original.call(this, channel, ...args);
  };
  globalThis.stageInputTest = {
    start() {
      last = 0;
      start = performance.now();
      stats = { arrivals: [], maxHandlerMs: 0, maxTimerGapMs: 0, begin: null, end: null };
    },
    take() {
      const result = stats;
      stats = null;
      return result;
    },
    dispose() {
      clearInterval(timer);
      receiver.off("message", before);
      receiver.off("message", after);
      target.send = original;
      delete globalThis.stageInputTest;
    }
  };
}

function maxGap(times) {
  let maximum = 0;
  for (let i = 1; i < times.length; i++) maximum = Math.max(maximum, times[i] - times[i - 1]);
  return maximum;
}

async function snapshot(control) {
  return control.evaluate(async () => {
    const { threeDCalibration: state } = await window.runtimePlayer.inputProfile.getStatus();
    const { packetCount } = await window.runtimePlayer.input.getStatus();
    const codes = new Map([
      ["入力が途切れたため、3Dの正面合わせを中止しました。", "gap-invalid-or-deadline"],
      ["3Dの正面合わせが時間切れになりました。", "watchdog"],
      ["正面を向いて静止し、もう一度お試しください。", "movement-or-untracked"]
    ]);
    return {
      packetCount, revision: state.revision, phase: state.phase, valid: state.valid,
      reason: state.phase === "failed" ? codes.get(state.message) ?? "other" : null
    };
  });
}

async function trials({ app, control, port, slot, record, profileId, frames }, panel, sender) {
  const saved = join(slot, "three-d-calibration", digest(profileId) + ".json");
  async function attempt(kind) {
    const previous = await snapshot(control);
    const interrupted = kind === "interrupted";
    const label = previous.phase === "failed" ? "Retry 3D Look Forward" : "3D Look Forward";
    const button = panel.getByRole("button", { name: label, exact: true });
    const sent = [];
    let stop = false;
    await app.evaluate(() => globalThis.stageInputTest.start());
    const feed = (async () => {
      for (let pass = 0; pass < 2; pass++) {
        const start = performance.now();
        for (const frame of frames) {
          const wait = start + frame.ms - performance.now();
          if (wait > 0) await delay(wait);
          if (stop) return;
          sent.push(performance.now());
          await new Promise((resolve, reject) =>
            sender.send(frame.bytes, port, "127.0.0.1", error => error ? reject(error) : resolve()));
        }
      }
    })();
    try {
      await Promise.all([feed, button.click({ timeout: 2200 }).then(async () => {
        if (interrupted) {
          await delay(100);
          stop = true;
        }
      })]);
    } finally {
      stop = true;
      await feed;
    }
    await delay(interrupted ? 400 : 80);
    const result = await until(async () => {
      const state = await snapshot(control);
      return ["failed", "ready"].includes(state.phase) && state;
    }, "calibration completion", 3000);
    const { arrivals, ...timing } = await app.evaluate(() => globalThis.stageInputTest.take());
    const { begin, end } = timing;
    assert(begin !== null && end !== null, "Missing calibration transitions");
    const during = arrivals.filter(t => t >= begin && t <= end);
    const metrics = {
      kind, retry: previous.phase === "failed", ...result, sent: sent.length, received: arrivals.length,
      maxSendGapMs: maxGap(sent), maxReceiveGapMs: maxGap(arrivals), ...timing,
      during: during.length, maxCaptureGapMs: maxGap([begin, ...during]), tailMs: end - (during.at(-1) ?? begin)
    };
    record("attempt", metrics);
    assert(result.packetCount - previous.packetCount === arrivals.length && arrivals.length <= sent.length);
    if (result.phase === "ready") {
      assert(result.valid && result.revision > previous.revision);
      await panel.getByText("Saved with profile", { exact: true }).waitFor();
    } else {
      assert(result.valid === previous.valid && result.revision === previous.revision);
      await panel.getByRole("button", { name: "Retry 3D Look Forward", exact: true }).waitFor();
    }
    return result;
  }

  await attempt("immediate");
  await delay(2000);
  let ready = await attempt("delayed");
  if (!ready.valid) ready = await attempt("recovery");
  assert(ready.valid && ready.phase === "ready");
  const before = sha(saved);
  const gap = await attempt("interrupted");
  assert(gap.phase === "failed" && gap.valid && gap.reason === "watchdog");
  assert(sha(saved) === before);
  await panel.getByText("The previous calibration is still active.", { exact: true }).waitFor();
  const retried = await attempt("retry");
  assert(retried.phase === "ready" && retried.valid && retried.revision > gap.revision);
}

async function exercise(session) {
  const { register, choose } = await import("../stage/w4-dual-common.mjs");
  const { control, app, slot, port, profileId } = session;
  const model = await register(session, "3d");
  await choose(control, model);
  await control.locator("nav").getByRole("button", { name: "Input", exact: true }).click();
  const panel = control.locator('section[aria-label="3D calibration"]');
  await panel.getByText("Will save with profile", { exact: true }).waitFor();
  await control.getByLabel("Receive port", { exact: true }).fill(String(port));
  const ready = await control.evaluate(async id => {
    const { inputProfile, input } = window.runtimePlayer;
    const state = await inputProfile.getStatus();
    return state.activeProfileId === id && state.threeDCalibration?.profileId === id &&
      state.threeDCalibration.phase === "uncalibrated" && (await input.getStatus()).connectionState === "idle";
  }, profileId);
  assert(ready);
  const probe = await socket(port, true);
  const sender = await socket(port, false).finally(() => new Promise(resolve => probe.close(resolve)));
  try {
    assert(await control.evaluate(async receivePort => {
      const status = await window.runtimePlayer.input.connect({ receivePort });
      return status.connectionState === "listening" && status.receivePort === receivePort && !status.iphoneHost;
    }, port));
    await app.evaluate(installTiming, { port, slot });
    try { await trials(session, panel, sender); }
    finally { await app.evaluate(() => globalThis.stageInputTest.dispose()); }
  } finally {
    await new Promise(resolve => sender.close(resolve));
    await control.evaluate(async () => { await window.runtimePlayer.input.disconnect(); });
  }
}

async function main() {
  const [mode = "--prepare", count = "5", ...extra] = process.argv.slice(2);
  assert(["--prepare", "--run"].includes(mode) && /^[1-5]$/.test(count) && !extra.length);
  assert.equal(realpathSync(local), local);
  const dir = mkdtempSync(join(local, "w4-input-"));
  const appDir = await verifyPackage(build, dir, false);
  const frames = recording();
  assert.equal(realpathSync(source), source);
  for (const file of ["avatar.bundle", "model.stage3d.json"]) copyFileSync(join(source, file), join(dir, file));
  const manifest = join(dir, "model.stage3d.json");
  assert(sha(join(dir, "avatar.bundle")) === json(manifest).sha256);
  console.log("Verified", build, basename(dir));
  if (mode === "--prepare") return;
  for (let index = 1; index <= Number(count); index++) {
    const env = setup(mkdtempSync(join(dir, "session-")));
    for (const file of ["avatar.bundle", "model.stage3d.json"]) copyFileSync(join(dir, file), join(env.dir, file));
    const tracking = await prepareTracking(env);
    disableOutputs(env.slot);
    const record = (event, data) => {
      const entry = { index, event, ...(event === "attempt" ? data : {}) };
      appendFileSync(join(dir, "events.jsonl"), JSON.stringify(entry) + "\n");
      console.log(JSON.stringify(entry));
    };
    await withPlayer({ ...env, ...tracking, appDir, frames, manifest: join(env.dir, "model.stage3d.json"), record }, exercise);
  }
}
main().catch(error => {
  console.error("Input test failed", error.code ?? error.name, error.stack?.match(/w4-calibration\.mjs:\d+/)?.[0]);
  process.exitCode = 1;
});
