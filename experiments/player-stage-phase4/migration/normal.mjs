// W3, Windows / Node 24. Read-only, with no path overrides or private diagnostics.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { activeProfile, audit, binding, outputs, readers } from "./audit.mjs";
import { inventory, stageViews, validateAudit, verifyRegistry } from "./candidate.mjs";
import { remieDirectory, verifyRemie } from "./remie.mjs";
import { validatePlan } from "../deploy/prepare.mjs";
import {
  activeFile, base, browserFile, channelFile, check, digest, files, readPlan, regular
} from "../verify/runtime/guard.mjs";

const original = join(base, "deploy/69635e8c-d29c-4169-bec0-e364ec7793db");
const backup = join(original, "backup/data");
const apply = join(base, "migration/8abf9efe-cfa3-49eb-b2ea-d90dd3569041/apply");
const candidate = join(apply, "data");
const trial = join(base, "../Phase3/data");
const tracking = "slots/tracking-default";
const autonomous = "slots/autonomous-default";
const roles = [tracking, autonomous];
const registry = "character-registry.json";
const selection = "stage-selection/runtime-player.json";
const windowFile = "window-state/runtime-player.json";
const stores = new Set(["outputs", "window-state", "stage-selection", "startup-state", "input-profiles",
  "model-mapping-profiles", "dynamics-tuning-profiles", "physiology-profiles", "neutral-motions",
  "speech-motions", "speech-motion-archive", "three-d-calibration", "browser-source", "channel"]);
const singles = new Set([registry, registry + ".v1.bak", ".legacy-adopted.json"]);
const read = path => readFileSync(regular(path));

export function request(args) {
  check(args.length === 1 && ["--before", "--applied", "--restored"].includes(args[0]));
  return args[0].slice(2);
}

// Only the two normal slots and legacy root. Skip Chromium, locks, logs and diagnostics.
export function settings(root) {
  const entries = new Map();
  for (const scope of ["", ...roles]) {
    const prefix = scope && scope + "/";
    for (const item of readdirSync(regular(join(root, scope), true))) {
      const key = item.toLowerCase();
      if (!stores.has(key) && !singles.has(key)) continue;
      check(item === key);
      const names = singles.has(key) ? [prefix + key] : files(root, prefix + key + "/");
      for (const name of names) {
        if (key === "browser-source" && name !== prefix + browserFile ||
            key === "channel" && name !== prefix + channelFile) continue;
        entries.set(name, read(join(root, name)));
      }
    }
  }
  return entries;
}

function windowState(api, bytes) {
  const parsed = api.parseRuntimePlayerWindowStateDocument(JSON.parse(bytes));
  check(parsed.ok && !parsed.warningMessages.length);
  return parsed.document;
}

export function compare(api, expected, current, restored) {
  check(same(new Set(expected.keys()), new Set(current.keys())));
  let windows = 0, selections = 0;
  for (const [name, before] of expected) {
    const after = current.get(name);
    if (before.equals(after)) continue;
    check(restored);
    if (roles.some(role => name === role + "/" + selection)) {
      check(same(JSON.parse(before), JSON.parse(after)));
      selections++;
    } else {
      const role = roles.find(role => name === role + "/" + windowFile);
      check(role);
      const old = windowState(api, before);
      const next = windowState(api, after);
      // A save may mirror the selected 2D view into the old window document.
      const selected = JSON.parse(expected.get(role + "/" + selection));
      check(Object.keys(old.windows).every(key => next.windows[key]?.bounds) &&
        (same(old.stageView, next.stageView) ||
          same(next.stageView.transform, selected.framing[selected.selectedModelId])) &&
        same(old.stageMotion, next.stageMotion) && same(old.stageEnvironment, next.stageEnvironment));
      windows++;
    }
  }
  return { compared: current.size, windows, selections };
}

function hashes(entries) {
  // Only validatePlan's file checks apply here. A checks the complete directory trees.
  return { files: new Map([...entries].map(([name, bytes]) => [name, digest(bytes)])), dirs: new Set() };
}

async function models(api, root, entries) {
  const slot = join(root, tracking);
  const plan = readPlan(entries);
  const before = await api.createCharacterRegistry(backup).read();
  const [host] = binding(before, await api.createStageFramingStore(join(backup, tracking)).read(), ["2d"]);
  const preview = api.resolveRuntimePlayerSlotLaunch({
    defaultUserDataPath: trial, argv: ["--role=trackingHost", "--profile=remie-phase3"]
  }).slotUserDataPath;
  const views = await api.createStageFramingStore(preview).read();
  const [copy, three] = binding(await api.createCharacterRegistry(trial).read(), views, ["2d", "3d"]);
  const legacy = join(backup, autonomous);
  const partner = api.parseRuntimePlayerStartupStateDocument(
    JSON.parse(read(join(legacy, "startup-state/runtime-player-startup.json")))).document.lastRuntimeExportDirectory;
  const source = JSON.parse(read(join(partner, "runtime-export.json"))).sourcePackage;
  const partnerView = windowState(api, read(join(legacy, windowFile))).stageView.transform;
  const inputs = { before, host, views, copy, three, partner, source, partnerView };
  const { body, other } = verifyRegistry(inputs, await api.createCharacterRegistry(root).read());
  await verifyRemie(api, remieDirectory, true);
  check((await api.resolveStage3dModel(body)).modelName === body.name);
  for (const [role, expected] of stageViews(inputs, body, other)) {
    const path = join(root, role);
    check(same(await api.createStageFramingStore(path).read(), expected));
    const route = await outputs(api, path, role === tracking);
    check(route.matchesRole && route.explicitBrowser && route.explicitSpout &&
      route.explicitFrame === (role === tracking) && route.matchesTrialBaseline === (role === tracking));
  }
  const active = activeProfile(api.parseInputProfileDocument(JSON.parse(entries.get(tracking + "/" + activeFile))));
  check(plan.profile === active.profileId && await new api.CalibrationStore(slot, active.profileId).read() === null);
}

export async function verify(args) {
  let phase = "setup";
  try {
    const mode = request(args);
    const live = join(process.env.APPDATA, "@private-2d-rigging-lab/runtime-player");
    const api = await readers();
    phase = "backup";
    const summary = read(join(original, "summary.json"));
    check(digest(summary) === "e6e2fcb4740d4fb2abffeff5acacbc5cbe89b233460bf8737d2893be78f356b4");
    check(inventory(backup).sha256 === JSON.parse(summary).data.sha256);
    const before = settings(backup);
    phase = "candidate";
    const changes = read(join(apply, "changes.json"));
    check(digest(changes) === "90cfd2588cd00381f97d0c7072c0f5d96e4fe8900ea24315b8e904eadc6de4a0");
    const after = settings(candidate);
    validatePlan(changes, hashes(before), hashes(after));
    phase = "sources";
    validateAudit(await audit(backup));
    phase = "normal";
    const current = settings(live);
    const counts = compare(api, mode === "before" ? before : after, current, mode === "restored");
    phase = "models";
    if (mode === "before") await models(api, candidate, after);
    else await models(api, live, current);
    return { ok: true, mode, ...counts };
  } catch {
    return { ok: false, phase };
  }
}

if (import.meta.main) {
  const result = await verify(process.argv.slice(2));
  console.log(JSON.stringify(result));
  if (!result.ok) process.exitCode = 1;
}
