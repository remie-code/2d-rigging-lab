// node experiments/player-stage-phase3/stage/w3.mjs player-XXXXXX [--models|--missing|--outputs]
// No scenario flag = preflight without starting Electron, Unity or any sender.
import assert from "node:assert/strict";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, appendFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { assertView, expectedView } from "../../../apps/player-3d/tests/preview/expect.mjs";
import { prepareTracking, verifyTracking } from "../input/w3-playback.mjs";
import { disableOutputs, json, setup, sha, until, verifyPackage, withPlayer } from "./w3-player.mjs";

const [build, mode = "--prepare", ...extra] = process.argv.slice(2);
assert(["--prepare", "--models", "--missing", "--outputs"].includes(mode) && extra.length === 0);
const root = import.meta.dirname;
const local = join(root, "local");
assert.equal(realpathSync(local), local);
const dir = mkdtempSync(join(local, "w3-"));
const env = setup(dir);
const origin = performance.now();
function record(event, details = {}) {
  const entry = { event, elapsedMs: Math.round(performance.now() - origin), utc: new Date().toISOString(), ...details };
  appendFileSync(join(dir, "events.jsonl"), JSON.stringify(entry) + "\n");
  console.log(JSON.stringify(entry));
}
const current = join(root, "../export/local/model");
const fresh = join(root, "../export/local/tests/1965c5ddb2e6492282ff76628a731967-fresh");
const source2d = join(root, "../frame/real/local/run-hy6RKD/model");
const model2d = join(dir, "model-2d");
const model3d = join(dir, "model-3d");
const manifest = join(model3d, "model.stage3d.json");
const selectionPath = join(env.slot, "stage-selection/runtime-player.json");
function install(source) {
  assert.equal(realpathSync(source), source);
  assert.equal(realpathSync(model3d), model3d);
  for (const file of ["avatar.bundle", "model.stage3d.json"]) {
    copyFileSync(join(source, file), join(model3d, file));
  }
  const { sha256, modelId, motion } = json(manifest);
  assert.equal(motion.version, 1);
  assert.equal(sha(join(model3d, "avatar.bundle")), sha256);
  record("model-installed", { sha256 });
  return { sha256, modelId };
}

const button = (page, name) => page.getByRole("button", { name, exact: true });
const state = control => control.evaluate(() => window.runtimePlayer.characters.read());
const getView = control => control.evaluate(() => window.runtimePlayer.stageView.getViewTransform());

async function register({ control, app }, kind, owner) {
  const field = name => control.getByRole(name.endsWith("name") ? "textbox" : "combobox", { name, exact: true });
  if (owner) {
    await field("Character").selectOption(owner);
    await field("Model").selectOption("");
  } else await field("Character name").fill("Remie");
  await field("Model type").selectOption(kind);
  await field(kind.toUpperCase() + " model name").fill("Studio " + kind.toUpperCase());
  // Only substitute the OS file picker. The Control button, preload, registration and validation run normally.
  await app.evaluate(({ dialog }, { path, property }) => {
    const original = dialog.showOpenDialog;
    dialog.showOpenDialog = async (_window, options) => {
      dialog.showOpenDialog = original;
      if (!options.properties.includes(property)) throw new Error("Unexpected registration picker");
      return { canceled: false, filePaths: [path] };
    };
  }, kind === "3d" ? { path: manifest, property: "openFile" } : { path: model2d, property: "openDirectory" });
  await button(control, kind === "3d" ? "Choose Manifest & Register" : "Choose Export & Register").click();
  const model = await until(async () => (await state(control)).list?.models.find(item => item.kind === kind),
    "registered " + kind);
  if (owner) assert.equal(model.characterId, owner);
  assert.equal((await state(control)).list.characters.length, 1);
  record("registered", model);
  return model;
}

async function displayed(control, model) {
  const status = await until(async () => {
    const { status } = await state(control);
    if (status.requestedModelId !== model.modelId || status.loading) return false;
    if (status.errorMessage) throw new Error(status.errorMessage);
    return status.displayedModelId === model.modelId && status.savedModelId === model.modelId && status;
  }, "displayed and saved " + model.kind, 45000);
  assert.equal(status.displayedKind, model.kind);
  if (model.kind === "2d") {
    const render = await until(async () => {
      const view = await control.evaluate(() => window.runtimePlayer.stageView.getStatus());
      if (view.status === "error") throw new Error("2D Stage render failed");
      return ["ready", "warning"].includes(view.status) && view;
    }, "2D Stage render", 20000);
    record("stage-render", { status: render.status, label: render.statusLabel });
  }
  const transform = await getView(control);
  record("selected", { kind: model.kind, id: model.modelId, transform });
  return transform;
}

async function choose(control, model, missing = false) {
  await control.getByRole("combobox", { name: "Model", exact: true }).selectOption(model.modelId);
  await button(control, "Show on Stage").click();
  if (!missing) return displayed(control, model);
  const status = await until(async () => {
    const { status } = await state(control);
    return status.requestedModelId === model.modelId && !status.loading && status.errorMessage && status;
  }, "missing runtime error");
  assert.equal(status.displayedModelId, null);
  assert.match(status.errorMessage, /3D/i);
  record("missing-runtime", { saved: status.savedModelId });
  return status;
}

async function edit({ control, preview }, action) {
  const frame = await control.evaluate(async () => (await window.runtimePlayer.outputs.getStatus()).frame);
  const before = await getView(control);
  const event = await preview(action);
  const expected = expectedView(before, frame, event);
  const after = await until(async () => {
    const value = await getView(control);
    return (action === "Wheel" ? value.zoomScale !== before.zoomScale : value.pan.x !== before.pan.x) && value;
  }, "view change after " + action);
  assertView(after, expected);
  record("view-edited", { action, after });
  return after;
}

async function models(config) {
  const { control, preview, capture, profileId } = config;
  const three = await register(config, "3d");
  await choose(control, three);
  assert.equal((await state(control)).list.models.length, 1);
  await capture("three-only");
  await verifyTracking(config);
  await capture("tracking");
  await button(control.locator("nav"), "Overview").click();
  await edit(config, "Drag");
  const edited = await edit(config, "Wheel");
  const initial = await preview("Close");
  await button(control, "Show 3D Preview").waitFor();
  assert.equal((await preview("Inspect")).visible, false);
  await capture("hidden");
  await button(control, "Show 3D Preview").click();
  await until(async () => (await state(control)).status.previewVisible === true, "preview restored");
  const reopened = await preview("Inspect");
  assert.equal(reopened.visible, true);
  assert.equal(reopened.playerProcessId, initial.playerProcessId);
  assertView(await getView(control), edited);
  const two = await register(config, "2d", three.characterId);
  await choose(control, two);
  await preview("Absent");
  // Subsequent child starts reuse this log path. Preserve first-session input timing locally.
  copyFileSync(join(config.slot, "stage3d.log"), join(config.dir, "first-tracking.log"));
  assertView(json(selectionPath).framing[three.modelId], edited);
  await capture("both-two");
  const updated = install(current);
  assert.equal(config.initial.modelId, updated.modelId);
  assert.notEqual(config.initial.sha256, updated.sha256);
  assertView(await choose(control, three), edited);
  assert.notEqual((await preview("Inspect")).playerProcessId, initial.playerProcessId);
  assert.equal((await state(control)).list.models.length, 2);
  await capture("both-three");
  return { three, edited, profileId };
}

async function restored(config, previous) {
  const { control, capture, preview } = config;
  assertView(await displayed(control, previous.three), previous.edited);
  assert((await preview("Inspect")).visible);
  await until(() => control.evaluate(async profileId => {
    const { threeDCalibration } = await window.runtimePlayer.inputProfile.getStatus();
    return threeDCalibration?.valid && threeDCalibration.profileId === profileId;
  }, previous.profileId), "restored calibration");
  assertView(json(selectionPath).framing[previous.three.modelId], previous.edited);
  await capture("restored");
  record("restored");
}

async function twoFirst(config) {
  const { control, capture, preview } = config;
  const two = await register(config, "2d");
  await choose(control, two);
  await capture("two-only");
  const three = await register(config, "3d", two.characterId);
  if (mode === "--missing") {
    const status = await choose(control, three, true);
    assert.equal(status.savedModelId, two.modelId);
    await capture("missing");
    await choose(control, two);
    await preview("Absent");
    await capture("recovered-two");
    return;
  }
  const { verifyOutputs } = await import("../frame/w3/verify-outputs.mjs");
  await verifyOutputs({
    ...config, select2d: () => choose(control, two), select3d: () => choose(control, three)
  });
  await preview("Absent");
  await capture("outputs-stopped");
}

async function main() {
  record("prepare", { build, mode, dir });
  const appDir = await verifyPackage(build, dir, mode === "--missing");
  const { sha256 } = json(join(local, build, "manifest.json"));
  record("verified", sha256);
  mkdirSync(model3d);
  const initial = install(mode === "--models" ? fresh : current);
  assert.equal(realpathSync(source2d), source2d);
  cpSync(source2d, model2d, { recursive: true });
  assert.equal(json(join(model2d, "runtime-export.json")).sourcePackage.packageRevision, 2242);
  if (mode === "--prepare") return;
  const tracking = mode === "--models" ? await prepareTracking(env) : {};
  disableOutputs(env.slot);
  const config = { ...env, ...tracking, appDir, initial, record };
  if (mode === "--models") {
    let previous;
    await withPlayer(config, async session => { previous = await models(session); });
    assert.equal(json(selectionPath).selectedModelId, previous.three.modelId);
    await withPlayer(config, session => restored(session, previous));
  } else await withPlayer(config, twoFirst);
}

try {
  await main();
  record("complete");
} catch (error) {
  record("failed", { code: error.code ?? error.name });
  throw error;
}
