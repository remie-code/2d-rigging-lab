import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { once } from "node:events";
import { cpSync, copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { assertPrivateExecutable } from "../../player-2d-spout/stage-guards.mjs";

const [trial, stage, gate] = process.argv.slice(2);
assert.match(trial, /^C:\\workspace\\remie\\private\\hand-tracking\\product\\D\\[a-f0-9]{32}\\[a-f0-9]{32}$/);
assert.match(gate, /^[a-f0-9]{32}$/);
const root = dirname(dirname(trial));
const build = join(root, gate);
const dir = join(trial, "companion");
const slotName = "test-" + randomUUID();
const name = "RiggingLab-Stage-" + slotName;
const profile = join(dir, "profile"), appData = join(dir, "appData");
const slot = join(profile, "slots", slotName);
const model = join(dir, "model");
const helper = join(dir, "native/spout2/out/production/spout2-sender.exe");
const isolated = join(root, "08658787059540cbbc27cbdcddb9dd5d/native/out/isolated/spout2-sender-isolated.exe");
const hashes = { helper: createHash("sha256").update(readFileSync(isolated)).digest("hex") };
assertPrivateExecutable(isolated, hashes.helper);
const electron = join(build, "electron/electron.exe");
assert.equal(realpathSync(electron), electron);
for (const path of [appData, dirname(helper), join(slot, "channel"), join(slot, "outputs"), join(slot, "stage-selection")])
  mkdirSync(path, { recursive: true });
const copy = (source, dest) => cpSync(source, dest, {
  recursive: true, force: false, errorOnExist: true,
  filter: file => { assert.equal(realpathSync(file), file); return true; }
});
copy(join(build, "apps/runtime-player/out"), join(dir, "out"));
copy(join("C:/workspace/remie/rigging/astra-chan/exports/astra-chan-runtime"), model);
copyFileSync(isolated, helper);
const write = (path, data) => writeFileSync(path, JSON.stringify(data), { flag: "wx" });
write(join(dir, "package.json"), { type: "module" });
write(join(slot, "channel/auto-open.json"), {version: 1, enabled: false});
write(join(dir, "stage.json"), { dir, role: "autonomousHost", slotName, appData, profile, slot, name, model, helper, hashes });
write(join(profile, "character-registry.json"), {
  version: 3, revision: 1, retired: [], characters: [{ characterId: "companion", name: "Companion", editedAt: 1 }],
  models: [{ kind: "2d", characterId: "companion", modelId: "partner", name: "Partner", editedAt: 1,
    directoryPath: model, packageId: "pkg_editor_workspace" }]
});
write(join(slot, "stage-selection/runtime-player.json"), {
  schemaVersion: "runtime-player-stage-selection-v2", selectedModelId: "partner", migration: { state: "complete" },
  recent: [{ characterId: "companion", kind: "2d", modelId: "partner" }],
  framing: { partner: { coordinateSpace: "stage-frame-center-v2", zoomScale: 1, pan: { x: 0, y: 0 } } }
});
for (const kind of ["spout2", "browser"]) write(join(slot, "outputs", kind + ".json"), {version: 1, enabled: kind === "spout2"});
const env = { ...process.env, APPDATA: appData, LOCALAPPDATA: appData };
for (const key of Object.keys(env)) if (/^(ELECTRON_|NODE_OPTIONS|STAGE_|RUNTIME_PLAYER_|HAND_REPLAY_)/.test(key)) delete env[key];
const child = spawn(electron, [join(import.meta.dirname, "companion.mjs"), "--user-data-dir=" + profile,
  "--profile=" + slotName, "--role=autonomousHost", "--disable-background-networking"], {
  cwd: dir, windowsHide: true, stdio: "ignore", env, timeout: 210000
});
const closed = once(child, "close");
try {
  const end = Date.now() + 30000;
  while (!existsSync(join(dir, "ready"))) {
    assert(Date.now() < end && child.exitCode === null, "Companion startup failed");
    await wait(200);
  }
  console.log("Autonomous 2D player and isolated sender active");
  const measure = spawn(process.execPath, ["--experimental-transform-types", join(import.meta.dirname, "measure.mjs"),
    trial, stage, "paired"], { windowsHide: true, stdio: "inherit" });
  assert.equal((await once(measure, "close"))[0], 0);
  assert.equal(child.exitCode, null);
} finally {
  writeFileSync(join(dir, "stop"), "ok", { flag: "wx" });
  assert.equal((await closed)[0], 0);
  assert(existsSync(join(dir, "released")));
}
