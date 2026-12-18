// Windows x64 / Node 24. Both preparation modes create a new inspection copy.
// --prepare      Test slot, initial 3D. Start-Remie.cmd, .lnk, then Playwright.
// --prepare-2d   Candidate slot name, initial 2D. .lnk only.
// After reserving the GPU: node w5-launch.mjs --run w5-XXXXXX (one prepared copy).
// The production Unity product shares HKCU and LocalLow with prior installations.
// Use the isolated Unity build for both scenarios and leave the real candidate closed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  appendFileSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync,
  mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync
} from "node:fs";
import { createRequire } from "node:module";
import { basename, join } from "node:path";
import { assertView, expectedView } from "../../../apps/player-3d/tests/preview/expect.mjs";
import { checkStage3dResources } from "../../../apps/runtime-player/scripts/check-stage3d-resources.mjs";
import { inspectionRoot, setupData, shortcut } from "./w5-candidate.mjs";
import { json, sha, until } from "./w3-player.mjs";

const [mode = "--prepare", id, ...extra] = process.argv.slice(2);
assert(process.platform === "win32" && !extra.length);
const prepare = mode === "--prepare" || mode === "--prepare-2d";
assert((prepare && id === undefined) || (mode === "--run" && /^w5-[A-Za-z0-9]{6}$/.test(id)));
const stage = import.meta.dirname;
const local = join(stage, "local");
const candidate = join(stage, "../../../apps/runtime-player/local/Phase3");
const isolated = join(stage, "../../../apps/player-3d/local/build-isolated");
let profile;
const frame = { logicalWidth: 1620, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1280 };
const checkReal = file => {
  assert.equal(realpathSync.native(file), file);
  return file;
};
const root = inspectionRoot(id ? join(checkReal(local), id) : mkdtempSync(join(checkReal(local), "w5-")));
checkReal(root);
const app = join(root, "win-unpacked");
const exe = join(app, "Runtime Player.exe");
const unity = join(app, "resources/stage3d");
const data = join(root, "data");

const registry = join(data, "character-registry.json");
const evidence = join(root, "evidence");
const build = json(checkReal(join(candidate, "manifest.json")));
assert.equal(build.registry, "production");

function snapshot(directory) {
  const files = {};
  for (const name of readdirSync(checkReal(directory), { recursive: true }).sort()) {
    const file = checkReal(join(directory, name));
    const item = lstatSync(file);
    if (item.isDirectory()) continue;
    assert(item.isFile() && item.nlink === 1, "Unexpected shared or special file: " + name);
    files[name.replaceAll("\\", "/")] = sha(file);
  }
  return files;
}

function record(event, fields = {}) {
  const entry = JSON.stringify({ event, utc: new Date().toISOString(), ...fields });
  appendFileSync(join(evidence, "events.jsonl"), entry + "\n");
  console.log(entry);
}

function off() {
  for (const kind of ["browser", "spout2"]) {
    assert.deepEqual(json(checkReal(join(slot, "outputs", kind + ".json"))), { version: 1, enabled: false });
  }
  assert.deepEqual(json(checkReal(join(slot, "outputs/frame.json"))), { version: 1, frame });
}

function preflight() {
  assert(!existsSync(lock), "Inspection slot in use");
  assert.equal(readFileSync(checkReal(join(root, "Start-Remie.cmd")), "ascii"),
    '@echo off\r\nstart "" "%~dp0Remie Stage.lnk"\r\n');
  shortcut(root, true, profile);
  assert.deepEqual(json(checkReal(join(root, "manifest.json"))), build);
  assert.equal(sha(checkReal(registry)), initial.registry);
  assert.deepEqual(snapshot(join(root, "models")), initial.models);
  assert.deepEqual(snapshot(app), initial.files);
  assert.equal(sha(exe), build.sha256.exe);
  assert.equal(sha(join(app, "resources/app.asar")), build.sha256.asar);
  assert.deepEqual(readFileSync(join(unity, "Stage3D_Data/app.info"), "utf8").trim().split(/\r?\n/),
    ["RiggingLab", "Stage3D-isolated"]);
  assert.equal(json(checkReal(settings)).selectedModelId, start.modelId);
  off();
}

const receipt = join(evidence, "copy.json");
if (prepare) {
  console.log("Preparing", root);
  mkdirSync(evidence);
  const product = join(candidate, "win-unpacked");
  assert.deepEqual(snapshot(product), build.files);
  const skip = join(product, "resources/stage3d");
  cpSync(product, app, { recursive: true, filter: src => src !== skip });
  assert(!existsSync(unity));
  cpSync(checkReal(isolated), unity, { recursive: true });
  copyFileSync(join(candidate, "manifest.json"), join(root, "manifest.json"));
  const files = snapshot(app);
  const normal = entries => Object.fromEntries(Object.entries(entries).filter(([name]) => !name.startsWith("resources/stage3d/")));
  assert.deepEqual(normal(files), normal(build.files));
  assert.deepEqual(snapshot(isolated), snapshot(unity));
  const option = mode === "--prepare" ? "--isolated-inspection" : "--inspection";
  const result = execFileSync(process.execPath, [join(stage, "w5-candidate.mjs"), option, root],
    { encoding: "utf8", windowsHide: true });
  profile = JSON.parse(result).profile;
  writeFileSync(receipt, JSON.stringify({ files, profile, models: snapshot(join(root, "models")), registry: sha(registry) }), { flag: "wx" });
}
const initial = json(checkReal(receipt));
profile = initial.profile;
const flat = profile === "remie-phase3";
if (!flat) assert.match(profile, /^test-[a-f0-9-]{36}$/);
const slot = join(data, "slots", profile);
const lock = join(slot, "slot.lock");
const settings = join(slot, "stage-selection/runtime-player.json");
const log = join(slot, "stage3d.log");
const [three, two] = json(checkReal(registry)).models;
assert.deepEqual([three.name, two.name], ["Remie 3D v1.7", "Remie 2D r2242"]);
await checkStage3dResources(unity, true);
const start = flat ? two : three;
if (prepare || !flat) await setupData(root, true, profile);
if (flat && prepare) {
  const selection = json(checkReal(settings));
  writeFileSync(settings, JSON.stringify({ ...selection, selectedModelId: two.modelId }, null, 2) + "\n");
}
assert.equal(json(checkReal(registry)).models[1].directoryPath, join(root, "models/remie-2d"));
assert.equal(json(checkReal(registry)).models[0].directoryPath, join(root, "models/remie-3d"));
preflight();
record("preflight", { run: basename(root), player: build.sha256, unity: "isolated", frame, profile,
  registered: [three.name, two.name], selected: start.name, browser: false, spout2: false });
if (prepare) process.exit(0);

// All launches use new settings, no network input, and an isolated Unity sender registry.
// The first two are native launches with no additional Chromium or debug switches.
const env = { ...process.env, APPDATA: evidence, LOCALAPPDATA: evidence, STAGE_TEST_FRAME_TIMES: join(evidence, "frames") };
for (const name of ["ELECTRON_RENDERER_URL", "ELECTRON_RUN_AS_NODE", "NODE_OPTIONS", "STAGE_TEST_CAPTURE_DIR", "STAGE_TOKEN"]) delete env[name];
const pwsh = (script, args) => execFileSync("pwsh.exe", [
  "-NoProfile", "-NonInteractive", "-File", join(stage, script), ...args
], { windowsHide: true, timeout: 15000, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const windowAction = (pid, action) => pwsh("w5-launch-window.ps1", ["-Run", id, "-PlayerId", String(pid), "-Action", action]);
const preview = (pid, action) => JSON.parse(pwsh("w3-preview.ps1", [
  "-ParentId", String(pid), "-Executable", join(unity, "Stage3D.exe"), "-Log", log, "-Action", action
]));
async function exited(pid) {
  await until(() => !existsSync(lock), "slot lock release", 30000);
  await until(() => {
    try { windowAction(pid, "Absent"); return true; } catch { return false; }
  }, "all copied processes to exit");
  off();
  record("exit", { pid, lock: false, remaining: 0 });
}
function frameLog(child, label) {
  const file = join(evidence, "frames." + child + ".render.csv");
  const lines = readFileSync(file, "utf8").trim().split(/\r?\n/).slice(1);
  assert(lines.length > 0 && lines.some(line => line.endsWith(",1")));
  for (const line of lines) assert.match(line, /^\d+,\d+,0,1080,1280,[01]$/);
  const contents = readFileSync(log, "utf8");
  assert.match(contents, /\[Stage3D\] INPUT .*samples=0 /);
  assert.doesNotMatch(contents, /samples=[1-9]|\[Stage3D\] [A-Z_]+_FAILED/);
  copyFileSync(log, join(evidence, label + ".log"));
  record("render", { label, child, frames: lines.length, output: false, samples: 0, hash: sha(file) });
}
const readView = () => json(settings).framing[three.modelId];
async function native(kind, expected) {
  preflight();
  const [launcher, args] = kind === "cmd"
    ? ["cmd.exe", ["/d", "/c", "Start-Remie.cmd"]]
    : ["pwsh.exe", ["-NoProfile", "-NonInteractive", "-Command", "Invoke-Item -LiteralPath './Remie Stage.lnk'"]];
  execFileSync(launcher, args, { cwd: root, env, timeout: 10000, windowsHide: true, stdio: "ignore" });
  const { pid, role } = await until(() => existsSync(lock) && json(lock), "tracking slot lock");
  assert.equal(role, "trackingHost");
  let child;
  try {
    record("launch", { kind, pid, profile });
    const control = await until(() => {
      try {
        const state = JSON.parse(windowAction(pid, "Inspect"));
        return state.title.includes(flat ? "Untitled model" : "GarmentKnot") && state;
      } catch (error) {
        if (error.stderr?.includes("Expected one Control window")) return false;
        throw error;
      }
    }, "loaded Control title", 45000);
    record("native-window", { kind, ...control });
    assert.equal(control.udp + control.senderHelpers, 0);
    if (flat) {
      assert(!existsSync(log));
      assert.equal(json(settings).selectedModelId, two.modelId);
    } else {
      const inspected = preview(pid, "Inspect");
      child = inspected.playerProcessId;
      assert(inspected.visible);
      assertView(readView(), expected);
      // The second edit depends on the actual restored transform, not only the file on disk.
      const event = preview(pid, kind === "cmd" ? "Drag" : "Wheel");
      assert.equal(event.playerProcessId, child);
      const target = expectedView(expected, frame, event);
      await until(() => {
        try { assertView(readView(), target); return true; } catch { return false; }
      }, "view persisted after " + event.action);
      record("native-view", { kind, before: expected, action: event.action, view: readView() });
    }
  } finally {
    if (existsSync(lock)) windowAction(pid, "Close");
    await exited(pid);
  }
  if (!flat) frameLog(child, kind);
  return readView();
}

if (flat) await native("lnk");
else {
  const edited = await native("cmd", readView());
  const restored = await native("lnk", edited);
  await controlRoundTrip(restored);
}
record("complete");

async function controlRoundTrip(restored) {
  preflight();
  const { _electron } = createRequire(join(stage, "../../../apps/editor/package.json"))("@playwright/test");
  const player = await _electron.launch({
    executablePath: exe, cwd: root, env, timeout: 30000,
    args: ["--user-data-dir=" + data, "--profile=" + profile, "--role=trackingHost",
      "--remote-debugging-address=127.0.0.1", "--disable-background-networking"]
  });
  const pid = await player.evaluate(() => process.pid);
  const children = [];
  try {
    const control = await until(() => player.windows().find(page => page.url().endsWith("/control/index.html")), "Control");
    control.setDefaultTimeout(10000);
    assert.equal(json(lock).pid, pid);
    assert.deepEqual(await player.evaluate(({app}) => [app.isPackaged, app.getPath("userData"), app.getAppPath()]),
      [true, slot, join(app, "resources/app.asar")]);
    for (const [label, model] of [["restored", three], ["two", two], ["three", three]]) {
      if (label !== "restored") {
        await control.getByRole("combobox", {name: "Model", exact: true}).selectOption(model.modelId);
        await control.getByRole("button", {name: "Show on Stage", exact: true}).click();
      }
      await until(async () => {
        const {status, list} = await control.evaluate(() => window.runtimePlayer.characters.read());
        if (status.errorMessage || status.warningMessage) throw Error(status.errorMessage || status.warningMessage);
        assert.equal(list.characters[0].name, "Remie");
        assert.deepEqual(list.models.map(m => m.name), [three.name, two.name]);
        return status.displayedModelId === model.modelId && status.savedModelId === model.modelId &&
          !status.loading && status.displayedKind === model.kind;
      }, label, 45000);
      const [input, outputs, view] = await control.evaluate(async () => {
        const { input, outputs, stageView } = window.runtimePlayer;
        return [(await input.getStatus()).connectionState, await outputs.getStatus(), await stageView.getViewTransform()];
      });
      assert.equal(input, "idle");
      for (const kind of ["browser", "spout2"]) {
        assert.equal(outputs[kind].enabled, false);
        assert.equal(outputs[kind].state, "stopped");
      }
      assert.deepEqual(outputs.frame, frame);
      assert.equal(outputs.senderName, "RiggingLab-Stage-" + profile);
      if (model === three) {
        assertView(view, restored);
        const state = preview(pid, "Inspect");
        assert(state.visible);
        children.push(state.playerProcessId);
      } else {
        const rendering = await until(async () => {
          const state = await control.evaluate(() => window.runtimePlayer.stageView.getStatus());
          if (state.status === "error") throw Error(state.message);
          return (state.status === "ready" || state.status === "warning" &&
            state.statusLabel === "Stage rendered with diagnostics") && state;
        }, "2D render");
        record("two-render", { rendering });
        pwsh("w3-preview.ps1", ["-ParentId", String(pid), "-Executable", join(unity, "Stage3D.exe"), "-Log", log, "-Action", "Absent"]);
        frameLog(children[0], "restored");
      }
      await control.screenshot({path: join(evidence, label + ".png"), fullPage: true});
      record("control", { label, pid, model: model.name, input, view, outputs });
    }
    assert.equal((await control.pageErrors()).length, 0);
  } finally {
    await player.close();
    await exited(pid);
  }
  frameLog(children[1], "three");
}
