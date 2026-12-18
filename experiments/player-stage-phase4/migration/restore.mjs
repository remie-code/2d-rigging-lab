// W2 post-run check. C verifies the run itself and its endpoints separately.
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { validPose } from "../../../apps/runtime-player/src/main/controllers/tracking/three-d/observation.ts";
import { activeProfile, readers } from "./audit.mjs";
import { activeFile, base, check, digest, files, permitted, readPlan, regular } from "../verify/runtime/guard.mjs";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const host = "slots/tracking-default/";
const partner = "slots/autonomous-default/";
const selection = "stage-selection/runtime-player.json";
const windowFile = "window-state/runtime-player.json";
const stores = new Set(["outputs", "window-state", "stage-selection", "startup-state", "input-profiles",
  "model-mapping-profiles", "dynamics-tuning-profiles", "physiology-profiles", "neutral-motions",
  "speech-motions", "speech-motion-archive", "three-d-calibration"]);

export function request(args) {
  const [migration, verify, flag] = args;
  check(uuid.test(migration) && uuid.test(verify) &&
    (args.length === 2 || (args.length === 3 && flag === "--calibrated")));
  return { probe: join(base, "migration", migration, "probe/data"),
    data: join(base, "verify", verify, "data"), calibrated: flag === "--calibrated" };
}

function disk(root) {
  return {
    list: name => readdirSync(regular(resolve(root, name), true)),
    names: prefix => files(root, prefix),
    read: name => readFileSync(regular(join(root, name)))
  };
}

function windowState(api, bytes) {
  const parsed = api.parseRuntimePlayerWindowStateDocument(JSON.parse(bytes));
  check(parsed.ok && !parsed.warningMessages.length);
  return parsed.document;
}

export function compare(api, probe, data, calibrated = false) {
  let phase = "probe";
  try {
    const source = new Map(probe.names("").map(name => {
      check(permitted(name));
      return [name, probe.read(name)];
    }));
    const plan = readPlan(source);
    const active = activeProfile(api.parseInputProfileDocument(JSON.parse(source.get(host + activeFile))));
    const mappings = [...source.keys()].filter(name => name.startsWith(host + "model-mapping-profiles/"));
    check(active.profileId === plan.profile && mappings.length > 0);
    const registry = JSON.parse(source.get("character-registry.json"));
    const owners = new Set(registry.characters.map(c => c.characterId));
    check(owners.size === 2 && registry.models.every(m => owners.has(m.characterId) && m.modelId));
    for (const role of [plan.trackingHost, plan.autonomousHost]) {
      const views = Object.values(role.framing);
      check(views.length === (role === plan.trackingHost ? 2 : 1) &&
        views.every(view => api.parseRuntimePlayerStageViewTransform(view)));
    }

    phase = "slots";
    const slots = data.list("slots");
    check(slots.length === 2);
    const targets = new Map();
    for (const slot of slots) {
      check(slot.startsWith("test-") && uuid.test(slot.slice(5)));
      const root = "slots/" + slot + "/";
      const id = JSON.parse(data.read(root + selection)).selectedModelId;
      const role = id === plan.trackingHost.model.modelId ? host : partner;
      check(role === host || id === plan.autonomousHost.model.modelId);
      targets.set(role, root);
    }
    check(targets.size === 2);

    phase = "settings";
    const expected = new Set();
    for (const [name, before] of source) {
      const root = [host, partner].find(prefix => name.startsWith(prefix));
      const relative = root ? name.slice(root.length) : name;
      const path = root ? targets.get(root) + relative : name;
      expected.add(path);
      const after = data.read(path);
      if (relative === selection) {
        check(same(JSON.parse(before), JSON.parse(after)));
      } else if (relative === windowFile) {
        const old = windowState(api, before);
        const next = windowState(api, after);
        check(Object.keys(old.windows).every(key => next.windows[key]?.bounds) &&
          same(old.stageMotion, next.stageMotion) && same(old.stageEnvironment, next.stageEnvironment));
      } else check(before.equals(after));
    }

    phase = "calibration";
    if (calibrated) {
      const path = targets.get(host) + "three-d-calibration/" + digest(active.profileId) + ".json";
      const saved = JSON.parse(data.read(path));
      check(saved.version === 1 && saved.profileId === active.profileId && validPose(saved.pose));
      expected.add(path);
    }

    // Inspect only Player stores. Never open a browser, channel, Chromium or log file.
    phase = "additionalSettings";
    for (const root of ["", ...targets.values()]) {
      for (const entry of data.list(root)) {
        const key = entry.toLowerCase();
        check(key !== "slot.lock" && key !== ".legacy-adopted.json");
        if (!stores.has(key)) continue;
        check(root && entry === key && data.names(root + entry + "/").every(path => expected.has(path)));
      }
    }
    return { ok: true, compared: source.size, mappings: mappings.length, calibrated };
  } catch {
    return { ok: false, phase };
  }
}

if (import.meta.main) {
  let result;
  try {
    const { probe, data, calibrated } = request(process.argv.slice(2));
    result = compare(await readers(), disk(probe), disk(data), calibrated);
  } catch {
    result = { ok: false, phase: "setup" };
  }
  console.log(JSON.stringify(result));
  if (!result.ok) process.exitCode = 1;
}
