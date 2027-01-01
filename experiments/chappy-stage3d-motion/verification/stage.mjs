import assert from "node:assert/strict";
import childProcess from "node:child_process";
import dgram from "node:dgram";
import { readFileSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { basename, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, dialog } from "electron";
import { recordSpeech, speech } from "./speech.mjs";
import { beforeSelection } from "./representatives.mjs";

const dir = process.cwd();
const id = basename(dir);
assert.match(id, /^[a-f0-9-]{36}$/);
const { mode, slotName, wave } = JSON.parse(readFileSync(join(dir, "build.json")));
assert(["w2", "w3", "w5", "w6"].includes(wave) && ["--check", "--live"].includes(mode));
assert.equal(dir, resolve(import.meta.dirname, "../../../apps/runtime-player/local/chappy-" + wave, id));
const switching = wave === "w6";
const full = switching || wave === "w5";
const acting = full || wave === "w3";
assert.equal(slotName, "test-" + (acting ? id.replaceAll("-", "").slice(0, 16) : id));
const profile = join(dir, "profile");
const slot = join(profile, "slots", slotName);
const out = join(dir, "runtime-player/out");
const sender = "RiggingLab-Stage-" + slotName;
assert(!app.isPackaged && !process.env.ELECTRON_RENDERER_URL && !process.env.STAGE_TEST_CAPTURE_DIR);
for (const flag of ["--profile=" + slotName, "--role=autonomousHost", "--user-data-dir=" + profile]) {
  assert(process.argv.includes(flag));
}
for (const key of ["userData", "sessionData"]) app.setPath(key, profile);
for (const key of ["appData", "pictures"]) app.setPath(key, join(dir, "appData"));
dgram.createSocket = () => { throw new Error("Unexpected UDP input"); };
const switchTest = switching && await import("./switch-stage.mjs");
const children = switching && switchTest.ownChildren(dir, mode, record);
if (!switching && mode === "--check") {
  const spawn = childProcess.spawn;
  const fixture = acting ? join(dir, "full.fixture.mjs")
    : resolve(import.meta.dirname, "../../../apps/runtime-player/src/main/stage/three-d/runtime.fixture.mjs");
  childProcess.spawn = (file, args, options) => {
    if (file === process.env.PROOF_NODE) return spawn(file, args, options);
    assert.equal(file, join(dir, "player-3d/local/build/Stage3D.exe"));
    return spawn(process.env.PROOF_NODE, [fixture, "autonomous", join(dir, "fixture.jsonl"), ...args], options);
  };
}
syncBuiltinESMExports();
dialog.showOpenDialog = async (_, options) => {
  if (switching && options.properties[0] === "openDirectory") {
    return { canceled: false, filePaths: [join(dir, "two")] };
  }
  assert.deepEqual(options.properties, ["openFile"]);
  return { canceled: false, filePaths: [
    switching ? join(dir, "three/model.stage3d.json") : resolve(import.meta.dirname, "../../../apps/player-3d/local/chappy-w1-bind/models/runtime/model.stage3d.json")
  ] };
};
dialog.showErrorBox = () => app.exit(1);
app.on("browser-window-created", (_, win) => {
  win.show = win.showInactive = win.focus = () => {};
  if (!switching) return;
  // Observe the 2D Stage frame before scheduling work on the busy renderer.
  const web = win.webContents;
  const send = web.send.bind(web);
  web.send = (channel, ...args) => {
    if (channel === "runtime-player:live-parameters:frame") {
      const [frame] = args;
      record("flat-input", {seq: frame.sequence, open: frame.parameterValues.param_mouth_open});
    }
    return send(channel, ...args);
  };
});

// Do not block the real host's input timer on a disk write during capture.
const observations = [];
function record(event, fields = {}) {
  observations.push(JSON.stringify({ event, ...fields, unixMs: Date.now() }));
}
async function until(label, read) {
  const end = performance.now() + 20000;
  do {
    const value = await read();
    if (value) return value;
    await delay(50);
  } while (performance.now() < end);
  throw new Error("Timeout: " + label);
}
async function surface(name) {
  const url = pathToFileURL(join(out, "renderer", name, "index.html")).href;
  const win = await until(name, () => BrowserWindow.getAllWindows().find(w =>
    w.webContents.getURL() === url && !w.webContents.isLoadingMainFrame()));
  return (method, ...args) => win.webContents.executeJavaScript(
    (name === "stage" ? "window.runtimePlayerStage." : "window.runtimePlayer.") + method + "(..." + JSON.stringify(args) + ")");
}

async function run() {
  await import(pathToFileURL(join(out, "main/main.js")).href);
  assert.equal(app.getPath("userData"), slot);
  const control = await surface("control");
  await control("windows.openSettings");
  const api = await surface("settings");
  const initial = await api("characters.read");
  assert.deepEqual(initial.list?.models, []);
  const registration = await api("characters.register", {
    characterName: "Chappy " + wave, modelName: "Fixture", kind: "3d"
  });
  assert.equal(registration.result, "registered", registration.message);
  const { modelId } = registration;
  const frame = { logicalWidth: 1620, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1280 };
  const output = await api("outputs.setFrame", frame);
  assert.deepEqual(output.frame, frame);
  assert.equal(output.senderName, sender);
  assert(!output.browser.enabled && !output.spout2.enabled);
  const endpoint = await until("Channel", async () => (await api("channel.getStatus")).endpointUrl);
  assert(/^ws:\/\/127\.0\.0\.1:\d+\/channel\?token=[A-Za-z0-9_-]+$/.test(endpoint));
  record("registered", { supports3d: initial.status.supports3d, sender, frame });
  assert.equal(initial.status.supports3d, true);
  if (switching) return switchTest.exchange({
    api, control, stage: await surface("stage"), record, until, children, dir, mode, sender, frame, endpoint, modelId
  });
  const verify = acting && await beforeSelection(endpoint, record, full);
  const selection = await control("characters.select", modelId);
  assert.equal(selection.result, "loaded", selection.message);
  const { status } = await control("characters.read");
  assert.equal(status.displayedKind, "3d");
  assert.equal(status.displayedModelId, modelId);
  assert.equal(status.savedModelId, modelId);
  assert.equal(status.loading, false);
  assert.equal(status.errorMessage, null);
  assert.equal(status.previewVisible, true);
  record("selected", { kind: status.displayedKind, preview: status.previewVisible });
  if (verify) await verify();
  if (mode === "--check") {
    await speech(dir, endpoint, record, "stream", full ? "check-all" : acting ? "check" : "interrupt");
    await delay(500);
    return;
  }
  assert.equal(mode, "--live");
  try {
    const active = await api("outputs.setEnabled", "spout2", true);
    assert.equal(active.spout2.state, "running", active.spout2.error);
    assert.equal(active.senderName, sender);
    assert.deepEqual(active.frame, frame);
    record("spout-open");
    await recordSpeech(dir, endpoint, record, acting, full);
  } finally {
    const stopped = await api("outputs.setEnabled", "spout2", false);
    assert.equal(stopped.spout2.state, "stopped", stopped.spout2.error);
    record("spout-closed");
  }
}

run().then(() => {
  writeFileSync(join(dir, "result.txt"), "passed");
}, error => {
  console.error(String(error.message).replace(/wss?:\/\/\S+|token=\S+/gi, "[redacted]"));
  writeFileSync(join(dir, "result.txt"), "failed");
}).finally(() => {
  try {
    writeFileSync(join(dir, "events.jsonl"), observations.join("\n") + "\n", { flag: "wx" });
  } finally {
    app.quit();
  }
});
