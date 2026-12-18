// Node 24 on Windows. W0 only: inspect the pre-migration sources without starting Player.
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { registerHooks } from "node:module";
import { isAbsolute, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

const player = resolve(import.meta.dirname, "../../../apps/runtime-player");
const trialRoot = join(player, "local/Phase3/data");
const exportRoot = resolve(import.meta.dirname, "../../player-stage-phase3/export/local/model");
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const json = (...args) => JSON.parse(readFileSync(join(...args), "utf8"));
const present = (...args) => !!lstatSync(join(...args), { throwIfNoEntry: false });

function check(condition) {
  if (!condition) throw new Error("Source mismatch");
}

// Like Phase 3's w5-candidate, reuse Player's readers including legacy compensation
// and the fingerprint-based stores. Scope extension resolution to these imports.
export async function readers() {
  const src = new URL("../../../apps/runtime-player/src/", import.meta.url);
  const hook = registerHooks({
    resolve(id, context, next) {
      if (context.parentURL?.startsWith(src.href) && id.startsWith(".")) {
        return next(id === "../physiology" ? id + "/index.ts" : id + ".ts", context);
      }
      return next(id, context);
    }
  });
  try {
    const api = {};
    for (const name of [
      "profile-slots/role-launch-resolution", "characters/character-registry",
      "startup-state/runtime-player-startup-state-document", "stage/framing/stage-framing-store",
      "window-state/window-state-document", "models/three-d/stage3d-manifest",
      "controllers/tracking/input-profiles/input-profile-document-parser",
      "controllers/tracking/input-profiles/input-profile-calibration-sections",
      "controllers/tracking/three-d/calibration-store", "models/two-d/mapping/runtime-export-auto-mapping",
      "models/two-d/mapping/profiles/model-mapping-profile-store",
      "dynamics-tuning-profiles/dynamics-tuning-profile-store", "physiology-profiles/physiology-profile-store",
      "outputs/output-settings", "outputs/output-frame-settings"
    ]) Object.assign(api, await import(new URL("main/" + name + ".ts", src)));
    return api;
  } finally {
    hook.deregister();
  }
}

function localDirectory(path) {
  check(isAbsolute(path) && /^[a-z]:\\/i.test(path) && realpathSync.native(path) === path);
  return path;
}

// SHA-256 of the concatenated lowercase file hashes, in the fixed order below.
// W0 production r2242 and r844 share a package ID. Neither ID nor revision alone
// proves that the registered/trial copy still contains the inspected artifacts.
const pins = {
  2242: "b86dc23daef2a70ebaebf654c45df76b67d7596c74417274bef06cda5f628a37",
  844: "97ccde1cfeff6458a1e97580db7248f9d1af4434302ca32dcc43049322d8c953"
};
function twoD(dir, revision, packageId) {
  localDirectory(dir);
  const files = ["runtime-export.json", "runtime/model.json", "runtime/atlas.json",
    "assets/textures/atlas_page_0.raw-rgba"];
  const artifacts = {};
  const hashes = files.map((name, i) => {
    const file = join(dir, name);
    check(realpathSync.native(file) === file && lstatSync(file).isFile());
    const bytes = readFileSync(file);
    if (i < 2) artifacts[i === 0 ? "manifest" : "model"] = JSON.parse(bytes.toString("utf8"));
    return sha(bytes);
  });
  check(sha(hashes.join("")) === pins[revision]);
  const source = artifacts.manifest.sourcePackage;
  check(source.packageId === packageId && source.packageRevision === revision);
  return { artifacts };
}

async function verify3d(api, dir, packageId) {
  const file = join(localDirectory(dir), "model.stage3d.json");
  const model = await api.readStage3dManifest(file);
  // Phase 3 W2 B manifest pins the v1.7 identity, motion v1 and verified bundle digest.
  check(model.packageId === packageId && model.sha256 === "f2d1131b82a623e9848502f869367d71550d23533e35030c70c734bf00bacc71" &&
    sha(readFileSync(file)) === "4a170e78559e36f7fc03a11f4880209172dc8d27538cb21ba45d828b1bd40e45");
}

export function binding(registry, selection, kinds) {
  check(registry.characters.length === 1 && registry.models.length === kinds.length &&
    selection.migration.state === "complete" && selection.framing.size === kinds.length);
  const models = kinds.map(kind => registry.models.find(model => model.kind === kind));
  check(models.every(model => model && model.characterId === registry.characters[0].characterId &&
    selection.framing.has(model.modelId)) && new Set(models.map(model => model.modelId)).size === kinds.length);
  check(models.some(model => model.modelId === selection.selectedModelId));
  return models;
}

export function activeProfile(parsed) {
  check(parsed.ok && !parsed.warningMessages.length);
  const { profiles, activeProfileId } = parsed.document;
  check(new Set(profiles.map(p => p.profileId)).size === profiles.length);
  const active = profiles.find(p => p.profileId === activeProfileId);
  check(active?.calibration && activeProfileId);
  return active;
}

export function mappingCheck(result, candidates) {
  check(result.state === "loaded" && !result.warningMessages.length);
  const { slots } = result.profile;
  const targets = new Set(candidates.map(c => c.parameterId));
  check(slots.length && new Set(slots.map(s => s.slotId)).size === slots.length &&
    slots.every(s => s.target === null ? !s.enabled : targets.has(s.target.parameterId)));
  return slots.length;
}

export async function outputs(api, slot, tracking) {
  const settings = api.createOutputSettings(slot);
  const browser = await settings.load("browser");
  const spout = await settings.load("spout2");
  const frame = await api.createOutputFrameSettings(slot).load();
  return {
    explicitBrowser: present(slot, "outputs/browser.json"),
    explicitSpout: present(slot, "outputs/spout2.json"),
    matchesRole: browser === !tracking && spout === tracking,
    explicitFrame: present(slot, "outputs/frame.json"),
    matchesTrialBaseline: isDeepStrictEqual(frame,
      { logicalWidth: 1620, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1280 })
  };
}

export async function audit(root) {
  let phase = "readers";
  try {
    const api = await readers();
    phase = "roles";
    const slot = (defaultUserDataPath, ...argv) => localDirectory(
      api.resolveRuntimePlayerSlotLaunch({ defaultUserDataPath, argv }).slotUserDataPath);
    const tracking = slot(localDirectory(root), "--role=trackingHost");
    const autonomous = slot(root, "--role=autonomousHost");
    const trial = slot(trialRoot, "--role=trackingHost", "--profile=remie-phase3");
    const startup = dir => {
      const result = api.parseRuntimePlayerStartupStateDocument(json(dir, "startup-state/runtime-player-startup.json"));
      check(result.ok && !result.warningMessages.length);
      return result.document.lastRuntimeExportDirectory;
    };

    phase = "registryAndViews";
    const selection = await api.createStageFramingStore(tracking).read();
    const preview = await api.createStageFramingStore(trial).read();
    const registry = await api.createCharacterRegistry(root).read();
    const trialRegistry = await api.createCharacterRegistry(trialRoot).read();
    const [host] = binding(registry, selection, ["2d"]);
    const [copy, three] = binding(trialRegistry, preview, ["2d", "3d"]);
    check(json(root, "character-registry.json").version === 1 &&
      json(trialRoot, "character-registry.json").version === 2 &&
      host.characterId !== copy.characterId && !preview.framing.has(host.modelId) &&
      startup(tracking) === host.directoryPath && host.directoryPath !== copy.directoryPath &&
      host.packageId === copy.packageId);
    const legacy = startup(autonomous);
    const oldView = json(autonomous, "window-state/runtime-player.json").stageView.transform;
    check(!present(autonomous, "stage-selection/runtime-player.json") && legacy !== host.directoryPath &&
      api.parseRuntimePlayerStageViewTransform(oldView));
    const views = {
      trackingLegacy: json(tracking, "stage-selection/runtime-player.json")
        .framing[host.modelId].coordinateSpace === "stage-viewport-px-v1",
      autonomousLegacy: oldView.coordinateSpace === "stage-viewport-px-v1",
      trialSelected2d: preview.selectedModelId === copy.modelId,
      normalized2dEqual: isDeepStrictEqual(selection.framing.get(host.modelId), preview.framing.get(copy.modelId))
    };

    phase = "tracking2d";
    const hostPayload = twoD(host.directoryPath, 2242, host.packageId);
    phase = "trial2d";
    twoD(copy.directoryPath, 2242, host.packageId);
    phase = "legacyAutonomous2d";
    const legacyPayload = twoD(legacy, 844, host.packageId);
    phase = "stage3d";
    await verify3d(api, three.directoryPath, three.packageId);
    await verify3d(api, exportRoot, three.packageId);

    phase = "input";
    const input = "input-profiles/ifacialmocap/profiles.json";
    const parsed = api.parseInputProfileDocument(json(tracking, input));
    const active = activeProfile(parsed);
    const sections = api.createInputProfileCalibrationSectionStatuses(active.calibration);
    const calibration = await new api.CalibrationStore(tracking, active.profileId).read();
    phase = "mapping";
    const mapping = await new api.ModelMappingProfileStore({ userDataPath: tracking }).loadProfile(hostPayload);
    const slots = mappingCheck(mapping, api.createDirectTargetCandidates(hostPayload));
    const dynamics = await new api.DynamicsTuningProfileStore({ userDataPath: tracking }).loadProfile(hostPayload);
    const physiology = await new api.PhysiologyProfileStore({ userDataPath: autonomous }).loadProfile(legacyPayload);
    check([dynamics, physiology].every(r => r.state !== "read-failed" && !r.warningMessages.length));

    phase = "outputs";
    return {
      ok: true,
      registry: {
        trackingV1SelectedAndStartupAgree: true, autonomousStartupOnly: true, trialV2Distinct: true,
        adoptionMarker: present(tracking, ".legacy-adopted.json"),
        rootStartupMatchesTracking: startup(root) === host.directoryPath
      },
      models: { trackingAndTrialR2242: true, autonomousLegacyR844: true, trialAndExportV17: true },
      views,
      input: {
        parsedProfiles: parsed.document.profiles.length, uniqueActive: true,
        readySections: sections.filter(s => s.status === "ready").length,
        active3dSaved: calibration !== null, trialProfilesPresent: present(trial, input),
        mappingSlots: slots, dynamicsLinked: dynamics.state === "loaded", physiologyLinked: physiology.state === "loaded"
      },
      tracking: await outputs(api, tracking, true),
      autonomous: await outputs(api, autonomous, false),
      trial: await outputs(api, trial, true)
    };
  } catch {
    // Never forward filesystem errors, invalid JSON, parser warnings or IDs.
    return { ok: false, phase };
  }
}

if (import.meta.main) {
  const root = process.env.APPDATA && join(process.env.APPDATA, "@private-2d-rigging-lab/runtime-player");
  const report = await audit(root);
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}
