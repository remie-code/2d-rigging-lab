// Windows x64. --check uses an isolated Electron host and a Node fixture in place of Unity.
// --live requires exclusive use of the GPU and the isolated Stage3D build.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { cpSync, readdirSync, mkdirSync, readFileSync, realpathSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { freemem } from "node:os";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { assertPrivateExecutable } from "../../player-2d-spout/stage-guards.mjs";
import { representatives, scenes, takes, catalogScenes } from "./representatives.mjs";

const [mode, wave = "w2", fixture, ...extra] = process.argv.slice(2);
assert(["--check", "--live"].includes(mode) && ["w2", "w3", "w5", "w6"].includes(wave) && !extra.length);
const live = mode === "--live";
const switching = wave === "w6";
const full = switching || wave === "w5";
const acting = full || wave === "w3";
const selected = full ? takes : representatives;
const continuous = full || (acting && fixture === "--continuous");
assert(!switching || fixture === undefined);
assert(fixture === undefined || (continuous && fixture === "--continuous") || (!live && acting && fixture === "--synthetic"));
const base = resolve(import.meta.dirname, "../../..");
const player = join(base, "apps/runtime-player");
const id = randomUUID();
const dir = join(player, "local/chappy-" + wave, id);
// Leave room for the 64-character profile hash on Unity's Windows file API.
const slotName = "test-" + (acting ? id.replaceAll("-", "").slice(0, 16) : id);
const profile = join(dir, "profile");
const slot = join(profile, "slots", slotName);
const out = join(dir, "runtime-player/out");
const appData = join(dir, "appData");
const helper = join(dir, "runtime-player/native/spout2/out/production/spout2-sender.exe");
const model = join(base, "apps/player-3d/local/chappy-w1-bind/models/runtime/model.stage3d.json");
const build = join(dir, "player-3d/local/build");
const sha = file => createHash("sha256").update(readFileSync(file)).digest("hex");

mkdirSync(join(player, "local/chappy-" + wave), { recursive: true });
mkdirSync(dir);
assert.equal(realpathSync(dir), dir);
assert.equal(realpathSync(model), model);
console.log("Run:", dir);
mkdirSync(appData);
mkdirSync(join(slot, "outputs"), { recursive: true });
writeFileSync(join(slot, "outputs/browser.json"), JSON.stringify({ version: 1, enabled: false }));
const exec = (file, args, cwd = dir) => execFileSync(file, args, {
  cwd, windowsHide: true, timeout: file === "python" ? 360000 : 120000, stdio: "inherit"
});
const hashes = { manifest: sha(model) };
const clips = full && live ? {} : undefined;
if (acting) {
  const install = file => {
    const target = join(slot, file);
    cpSync(join(player, "assets", file), target);
    hashes[file] = sha(target);
  };
  if (switching) {
    const source = resolve("C:/workspace/remie/rigging/astra-chan/exports/astra-chan-runtime");
    assert.equal(realpathSync(source), source);
    for (const file of ["runtime-export.json", "runtime/model.json", "runtime/atlas.json", "assets/textures/atlas_page_0.raw-rgba"]) {
      const destination = join(dir, "two", file);
      assert.equal(realpathSync(join(source, file)), join(source, file));
      cpSync(join(source, file), destination);
      hashes["two/" + file] = sha(destination);
    }
    const three = resolve(model, "..");
    for (const name of ["model.stage3d.json", "avatar.bundle"]) {
      assert.equal(realpathSync(join(three, name)), join(three, name));
      cpSync(join(three, name), join(dir, "three", name));
    }
    for (const kind of ["speech-motions", "neutral-motions"]) {
      for (const name of readdirSync(join(player, "assets", kind)).filter(n => n.endsWith(".json"))) install(kind + "/" + name);
    }
  }
  hashes.bundle = sha(join(model, "../avatar.bundle"));
  assert.equal(hashes.bundle, JSON.parse(readFileSync(model)).sha256);
  if (full) {
    const neutral = readdirSync(join(player, "assets/stage3d-motions/neutral")).filter(file => file.endsWith(".json"));
    assert.equal(neutral.length, 22);
    for (const file of neutral) install("stage3d-motions/neutral/" + file);
    if (fixture === "--synthetic") install("stage3d-motions/profiles/" + hashes.bundle + ".json");
  }
  if (fixture === "--synthetic") {
    // Exercise IPC and the real decision path before the authored clips are available.
    const speech = join(slot, "stage3d-motions/speech");
    mkdirSync(speech, { recursive: true });
    for (const { clipId } of selected) {
      writeFileSync(join(speech, clipId + ".json"), JSON.stringify({
        version: 1, id: clipId, kind: "speech", durationMs: 500,
        entry: { cueMs: 0, holdMs: 0, hipsMs: 250, trunkMs: 250, neckMs: 250, headMs: 250,
          faceMs: 100, fingersMs: 150, releaseMs: 250 },
        tracks: [{ target: "face.Blink", keys: [{ timeMs: 0, value: [1] }] }]
      }));
    }
  } else {
    assert(join(slot, "stage3d-motions/profiles/" + hashes.bundle + ".json").length < 260,
      "Unity Mono needs a shorter absolute path for the model profile");
    install("stage3d-motions/profiles/" + hashes.bundle + ".json");
    for (const { clipId } of selected) {
      const file = "stage3d-motions/speech/" + clipId + ".json";
      install(file);
      if (clips) {
        const {durationMs, entry} = JSON.parse(readFileSync(join(slot, file)));
        clips[clipId] = {durationMs, cueMs: entry.cueMs};
      }
    }
  }
  for (const name of new Set(selected.map(row => row.performanceId))) {
    for (const kind of ["performances", "performance-bindings/3d"]) install(kind + "/" + name + ".json");
  }
  if (!live) {
    // Extend the W2 fixture only inside this disposable run. Never alter the shipping IPC implementation.
    let source = readFileSync(join(player, "src/main/stage/three-d/runtime.fixture.mjs"), "utf8");
    if (full) source = source.replace("process.exit(91), 15000", "process.exit(91), 60000");
    for (const [before, after] of [
      ["chinRight: false", "chinRight: !!approval.profileSha256"],
      ['"Blink", "EyeSmile", "MouthSmile"', '"Blink", "EyeSmile", "MouthSmile", "Wink.L", "Wink.R", "WrySmile", "Startled", "MouthFlat"']
    ]) {
      assert.equal(source.split(before).length, 2);
      source = source.replace(before, after);
    }
    writeFileSync(join(dir, "full.fixture.mjs"), source);
  }
}
exec("pwsh.exe", ["-NoProfile", "-NonInteractive", "-File", join(import.meta.dirname, "receiver.ps1"), id, wave,
  ...(continuous ? ["-Continuous"] : [])]);
exec(process.execPath, ["node_modules/electron-vite/bin/electron-vite.js", "build", "--outDir", out], player);
hashes.parent = sha(join(out, "main/main.js"));
if (live) {
  cpSync(join(player, "native/spout2/out/isolated/spout2-sender-isolated.exe"), helper);
  cpSync(join(base, "apps/player-3d/local/build-isolated"), build, { recursive: true });
  const plugin = join(build, "Stage3D_Data/Plugins/x86_64/StageSpout.dll");
  hashes.helper = sha(helper);
  hashes.plugin = sha(plugin);
  hashes.child = sha(join(build, "Stage3D.exe"));
  for (const dll of ["Assembly-CSharp.dll", "RiggingLab.Stage3D.Format.dll"]) {
    hashes[dll] = sha(join(build, "Stage3D_Data/Managed", dll));
  }
  assertPrivateExecutable(helper, hashes.helper);
  assertPrivateExecutable(plugin, hashes.plugin);
}
if (live && continuous) {
  const disk = statfsSync(dir);
  assert(freemem() > 3e9 && disk.bavail * disk.bsize > 3e9, "Insufficient memory or disk for preview frames");
}
writeFileSync(join(dir, "build.json"), JSON.stringify({ mode, hashes, slotName, wave, fixture, clips }, null, 2));
const electron = createRequire(join(player, "package.json"))("electron");
const env = { ...process.env, APPDATA: appData, LOCALAPPDATA: appData, PROOF_NODE: process.execPath };
for (const key of Object.keys(env)) {
  if (/^(STAGE_|ELECTRON_|NODE_OPTIONS|NODE_PATH)/i.test(key)) delete env[key];
}
if (live) env.STAGE_TEST_AUTONOMOUS_LOG = join(dir, "motion.csv");
try {
  execFileSync(electron, [
    join(import.meta.dirname, "stage.mjs"), "--user-data-dir=" + profile, "--role=autonomousHost",
    "--profile=" + slotName, ...(live ? [] : ["--disable-gpu"])
  ], { cwd: dir, windowsHide: true, stdio: "inherit", timeout: 180000, env });
  assert.equal(readFileSync(join(dir, "result.txt"), "utf8"), "passed");
} finally {
  // Includes the generated Channel token. Never retain the test profile or Chromium cache.
  for (const path of [profile, appData]) {
    rmSync(path, { recursive: true, force: true, maxRetries: 4, retryDelay: 300 });
  }
}
if (live) {
  const inspection = execFileSync(helper, ["inspect", "RiggingLab-Stage-" + slotName], { windowsHide: true });
  assert.deepEqual(JSON.parse(inspection), { state: "absent", name: "RiggingLab-Stage-" + slotName });
  console.log("Sender released:", id);
  if (!switching) exec("python", ["-X", "utf8", join(import.meta.dirname, full ? "catalog.py" : acting ? "acting.py" : "video.py"), id]);
} else if (!switching) {
  const trace = readFileSync(join(dir, "fixture.jsonl"), "utf8").trim().split("\n").map(JSON.parse);
  const frames = trace.filter(row => row.type === "autonomousFrame").map(row => row.frame);
  assert(trace.some(row => row.type === "autonomousActivate" && row.final));
  const peaks = {};
  for (const key of "aiueo") peaks[key] = Math.max(...frames.map(frame => frame.mouth[key]));
  assert(Object.values(peaks).every(value => value > 0));
  for (const { mouth } of frames) {
    assert(Math.abs(mouth.a + mouth.i + mouth.u + mouth.e + mouth.o - mouth.open) < 1e-6);
  }
  assert.equal(frames.at(-1).mouth.open, 0);
  if (acting) {
    if (full) {
      assert(frames.some(frame => frame.neutral?.poseId));
      const pages = trace.filter(row => row.type === "autonomousActivate");
      assert.deepEqual(pages.map(p => p.final), [false, false, false, false, true]);
      assert.deepEqual(pages.map(p => p.approval.speech.length + p.approval.neutral.length), [16, 16, 16, 16, 10]);
      assert.deepEqual(pages.flatMap(p => p.approval.speech.map(s => s.id)).sort(), selected.map(s => s.clipId).sort());
      assert.equal(new Set(pages.flatMap(p => p.approval.neutral.map(n => n.id))).size, 22);
    }
    const plays = trace.filter(row => row.type === "autonomousEvent" && row.event.op === "play");
    const key = ({performanceId, attentionTargetId, clipId}) => [performanceId, attentionTargetId, clipId];
    const expected = (full ? catalogScenes(true) : scenes(true)).flatMap(s => s.actions.map(key));
    assert.deepEqual(plays.map(row => key(row.event)), expected);
  }
  console.log("Mock child", frames.length, "frames", peaks);
}
if (switching) exec("python", ["-B", "-X", "utf8", join(import.meta.dirname, "switch-report.py"), id]);
console.log("Passed:", mode, id);
