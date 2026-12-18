// Node 24, Windows. After packaging, run with --prepare once, or --inspection
// <absolute stage/local/w5-XXXXXX> on a separate copy of win-unpacked + manifest.json.
// --isolated-inspection <same root> uses a unique test slot for the isolated Unity copy.
// --check verifies the untouched first-run setup without launching the Player.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  constants, copyFileSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync
} from "node:fs";
import { registerHooks } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const stage = import.meta.dirname;
const player = resolve(stage, "../../../apps/runtime-player");
const candidate = join(player, "local/Phase3");
const quickstart = join(stage, "../../../discussion/runtime-player/implementation/reviews/player-stage-phase3/w5-quickstart.md");
const defaultProfile = "remie-phase3";
const frame = { logicalWidth: 1620, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1280 };
const link = "Remie Stage.lnk";
const cmd = "Start-Remie.cmd";
const command = '@echo off\r\nstart "" "%~dp0Remie Stage.lnk"\r\n';
const json = file => JSON.parse(readFileSync(file, "utf8"));
const sha = file => createHash("sha256").update(readFileSync(file)).digest("hex");

// The two Remie sources from w4-dual-fixtures. Pin all six files, including
// the atlas and texture omitted from the earlier benchmark identifier.
const sources = [
  ["remie-2d", join(stage, "../frame/real/local/run-hy6RKD/model"), {
    "runtime-export.json": "805f2f27fc4f548438860051376bfb8c1ab9a807d98fdbf70a8da59d43419c13",
    "runtime/atlas.json": "fa8943bffa65f177415516c1de4c115f27f8628e79b3cd89d0d9069c79e8cfbe",
    "runtime/model.json": "10b0adec00bca6c8497b0399aaf2f04973faded61f6aab2bcdd9f9e37b332c30",
    "assets/textures/atlas_page_0.raw-rgba": "1dcebf05ff87291e618250a3e95cea75c071bf4abdd7ead388f7270fb3d6b937"
  }],
  ["remie-3d", join(stage, "../export/local/model"), {
    "model.stage3d.json": "4a170e78559e36f7fc03a11f4880209172dc8d27538cb21ba45d828b1bd40e45",
    "avatar.bundle": "f2d1131b82a623e9848502f869367d71550d23533e35030c70c734bf00bacc71"
  }]
];

// Use the same registry, selection and frame parsers as the installed Player.
// Scope extension resolution to its source modules and remove it after import.
const src = pathToFileURL(join(player, "src/"));
const hook = registerHooks({
  resolve(id, context, next) {
    return next(context.parentURL?.startsWith(src.href) && id.startsWith(".") ? id + ".ts" : id, context);
  }
});
const load = id => import(new URL("main/" + id + ".ts", src));
const { createCharacterRegistry } = await load("characters/character-registry");
const { readStage3dManifest } = await load("models/three-d/stage3d-manifest");
const { createStageFramingStore } = await load("stage/framing/stage-framing-store");
const { createResetRuntimePlayerStageViewTransform } = await load("window-state/window-state-document");
const { resolveRuntimePlayerSlotLaunch } = await load("profile-slots/role-launch-resolution");
const { createOutputSettings } = await load("outputs/output-settings");
const { createOutputFrameSettings } = await load("outputs/output-frame-settings");
hook.deregister();

function ordinary(file) {
  assert.equal(realpathSync.native(file), file);
  assert(lstatSync(file).isFile());
  return file;
}

export function inspectionRoot(root) {
  assert.equal(dirname(root), join(stage, "local"));
  assert.match(basename(root), /^w5-[A-Za-z0-9]{6}$/);
  return root;
}

export function assertFresh(root) {
  for (const name of ["models", "data", link, cmd]) {
    assert(!lstatSync(join(root, name), { throwIfNoEntry: false }), "Already exists: " + name);
  }
}

export function copyQuickstart(root) {
  copyFileSync(ordinary(quickstart), join(root, "README.txt"), constants.COPYFILE_EXCL);
}

function checkBuild(root) {
  assert.equal(realpathSync.native(root), root);
  for (const name of ["models/remie-3d/avatar.bundle", "data/character-registry.json", link, cmd]) {
    execFileSync("git", ["check-ignore", "-q", "--", join(root, name)], { cwd: stage, windowsHide: true });
  }
  const manifest = json(ordinary(join(root, "manifest.json")));
  assert.equal(manifest.registry, "production");
  assert.equal(sha(ordinary(join(root, "win-unpacked/Runtime Player.exe"))), manifest.sha256.exe);
  assert.equal(sha(ordinary(join(root, "win-unpacked/resources/app.asar"))), manifest.sha256.asar);
}

function modelFiles(root) {
  return sources.flatMap(([name, source, files]) => Object.entries(files).map(([file, hash]) => ({
    source: join(source, file), target: join(root, "models", name, file), hash
  })));
}

function argumentsFor(root, profile) {
  if (profile !== defaultProfile) {
    inspectionRoot(root);
    assert.match(profile, /^test-[a-f0-9-]{36}$/);
  }
  return ["--user-data-dir=" + join(root, "data"), "--profile=" + profile, "--role=trackingHost"];
}

export function shortcut(root, check, profile = defaultProfile) {
  if (!check) assert(!lstatSync(join(root, link), { throwIfNoEntry: false }), "Shortcut already exists");
  const [data, ...flags] = argumentsFor(root, profile);
  const args = ['"' + data + '"', ...flags].join(" ");
  const saved = JSON.parse(execFileSync("pwsh.exe", [
    "-NoProfile", "-NonInteractive", "-File", join(stage, "w5-candidate-shortcut.ps1"),
    "-Root", root, ...(check ? ["-Check"] : [])
  ], { encoding: "utf8", windowsHide: true, env: { ...process.env, W5_PLAYER_ARGUMENTS: args } }));
  assert.deepEqual(saved, {
    executable: join(root, "win-unpacked/Runtime Player.exe"), arguments: args, directory: root
  });
}

export async function setupData(root, check, profile = defaultProfile) {
  const data = join(root, "data");
  const launch = resolveRuntimePlayerSlotLaunch({ argv: argumentsFor(root, profile), defaultUserDataPath: data });
  assert.equal(launch.kind, "role-resolved");
  assert.equal(launch.role, "trackingHost");
  assert.equal(launch.adoptsLegacyDefaults, false);
  const slot = launch.slotUserDataPath;
  assert.equal(slot, join(data, "slots", profile));
  const flat = join(root, "models/remie-2d");
  const avatar = join(root, "models/remie-3d");
  const { sourcePackage } = json(ordinary(join(flat, "runtime-export.json")));
  assert.equal(sourcePackage.packageRevision, 2242);
  const three = await readStage3dManifest(join(avatar, "model.stage3d.json"));
  const registry = createCharacterRegistry(data);
  const views = createStageFramingStore(slot);
  const outputs = createOutputSettings(slot);
  const frames = createOutputFrameSettings(slot);
  const reset = createResetRuntimePlayerStageViewTransform();
  if (!check) {
    mkdirSync(data);
    const model = await registry.register({
      kind: "3d", characterName: "Remie", modelName: "Remie 3D v1.7",
      directoryPath: avatar, packageId: three.packageId
    });
    const two = await registry.register({
      kind: "2d", characterId: model.characterId, modelName: "Remie 2D r2242",
      directoryPath: flat, packageId: sourcePackage.packageId
    });
    await views.read();
    await views.save({
      selectedModelId: model.modelId, migration: { state: "complete" },
      framing: new Map([[model.modelId, reset], [two.modelId, reset]])
    });
    await outputs.save("browser", false);
    await outputs.save("spout2", false);
    await frames.load();
    await frames.save(frame);
  }
  const snapshot = await registry.read();
  const [model, two] = snapshot.models;
  assert.equal(snapshot.models.length, 2);
  assert.deepEqual(snapshot.characters, [{ characterId: model.characterId, name: "Remie" }]);
  assert.equal(two.characterId, model.characterId);
  assert.deepEqual([model.kind, model.directoryPath, model.packageId], ["3d", avatar, three.packageId]);
  assert.deepEqual([two.kind, two.directoryPath, two.packageId], ["2d", flat, sourcePackage.packageId]);
  assert.deepEqual(await views.read(), {
    selectedModelId: model.modelId, migration: { state: "complete" },
    framing: new Map([[model.modelId, reset], [two.modelId, reset]])
  });
  assert.deepEqual(await frames.load(), frame);
  for (const kind of ["browser", "spout2"]) {
    ordinary(join(slot, "outputs", kind + ".json"));
    assert.equal(await outputs.load(kind), false);
  }
  return { profile, frame, selected: model.name, alternate: two.name, bundle: three.sha256 };
}

async function prepare(root, check, profile = defaultProfile) {
  checkBuild(root);
  const files = modelFiles(root);
  if (!check) {
    assertFresh(root);
    for (const { source, hash } of files) assert.equal(sha(ordinary(source)), hash, source);
    if (root === candidate) copyQuickstart(root);
    mkdirSync(join(root, "models"));
    for (const { source, target } of files) {
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(source, target, constants.COPYFILE_EXCL);
    }
  }
  for (const { target, hash } of files) assert.equal(sha(ordinary(target)), hash, target);
  const result = await setupData(root, check, profile);
  shortcut(root, check, profile);
  if (!check) writeFileSync(join(root, cmd), command, { flag: "wx" });
  assert.equal(readFileSync(ordinary(join(root, cmd)), "ascii"), command);
  console.log(JSON.stringify({ root, ...result, checkedModelFiles: files.length, launcher: link }));
}

if (import.meta.main) {
  const [mode, root, ...extra] = process.argv.slice(2);
  assert(!extra.length);
  if (mode === "--isolated-inspection") await prepare(inspectionRoot(root), false, "test-" + randomUUID());
  else if (mode === "--inspection") await prepare(inspectionRoot(root), false);
  else {
    assert(["--prepare", "--check"].includes(mode) && !root);
    await prepare(candidate, mode === "--check");
  }
}
