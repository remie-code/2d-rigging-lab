// Read-only, after the two isolated Player processes have exited.
import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { readers } from "../../player-stage-phase4/migration/audit.mjs";
import { browserFile, channelFile, check, digest, files, permitted, readPlan, regular, roles }
  from "../../player-stage-phase4/verify/runtime/guard.mjs";
import { baselinePins, root } from "../runtime/guard.mjs";
import { runtimePlayerMappingSlotIds } from "../../../apps/runtime-player/src/preload/model-mapping-bridge-contract.ts";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const selection = "stage-selection/runtime-player.json";
const windowFile = "window-state/runtime-player.json";
const registry = "character-registry.json";
const special = new Set(["input-profiles", "three-d-calibration", "model-mapping-profiles",
  "dynamics-tuning-profiles", "physiology-profiles", "neutral-motions", "speech-motions",
  "speech-motion-archive", "outputs", "channel", "browser-source", "startup-state",
  "stage-selection", "window-state", "input-preferences.json", "slot.lock"]);

// Rebuild the pinned P4 inventory from memory. No model directories are opened.
function inventory({ data, slots, initial, plan, restart }) {
  check(typeof restart === "boolean" && dirname(dirname(data)) === root &&
    uuid.test(basename(dirname(data))) && basename(data) === "data");
  regular(data, true);
  const source = new Map();
  const extra = new Set();
  const changes = new Map();
  const prefixes = roles.map((role, i) => {
    const slot = slots[role];
    check(slot.startsWith("test-") && uuid.test(slot.slice(5)));
    const prefix = "slots/" + slot + "/";
    for (const file of [browserFile, "channel/auto-open.json", "input-preferences.json", ...(i ? [channelFile] : [])]) {
      extra.add(prefix + file);
    }
    changes.set(prefix + selection, { role, file: selection });
    changes.set(prefix + windowFile, { role, file: windowFile });
    return prefix;
  });
  check(prefixes[0] !== prefixes[1]);
  const calibration = prefixes[0] + "three-d-calibration/" + digest(plan.profile) + ".json";
  for (const key of extra) check(initial.has(key));
  for (const [name, bytes] of initial) {
    check(Buffer.isBuffer(bytes));
    if (extra.has(name) || name === calibration) continue;
    const role = prefixes.findIndex(prefix => name.startsWith(prefix));
    check(name === registry || role >= 0);
    const original = name === registry ? name :
      (role ? "slots/autonomous-default/" : "slots/tracking-default/") + name.slice(prefixes[role].length);
    check(permitted(original));
    source.set(original, bytes);
  }
  const hashes = [...source.keys()].sort().map(name => [name, digest(source.get(name))]);
  check(source.size === 108 && digest(JSON.stringify(hashes)) === baselinePins[3] && same(readPlan(source), plan));
  for (const name of files(data)) {
    if (initial.has(name) || /^character-registry\.json\.(lock|[0-9a-f]{64}\.use)$/.test(name)) continue;
    const prefix = prefixes.find(p => name.startsWith(p));
    if (name.startsWith("slots/")) check(prefix);
    const path = prefix ? name.slice(prefix.length) : name;
    // Chromium caches and local process diagnostics are not persisted settings.
    check(!special.has(path.split("/")[0].toLowerCase()) && !/\.(json|bak|tmp)$/i.test(path));
  }
  return { changes, calibration };
}

// P4 W2-B counts documents, stored slots, and live automatic mappings separately.
// These two models share a package ID. A revision must be checked as well.
function mappingDocuments(docs, plan) {
  const revisions = new Set(docs.map(d => d.exportIdentity.packageRevision));
  check(docs.length === 13 && revisions.size === 13 && !revisions.has(844));
  for (const { exportIdentity, slots } of docs) {
    check(exportIdentity.packageId === plan.trackingHost.model.packageId &&
      new Set(slots.map(s => s.slotId)).size === slots.length &&
      slots.every(s => s.enabled === true && !!s.target?.parameterId && runtimePlayerMappingSlotIds.includes(s.slotId)));
  }
  check(docs.reduce((n, doc) => n + doc.slots.length, 0) === 188);
  const current = docs.find(d => d.exportIdentity.packageRevision === 2242);
  check(current.slots.length === 16 && new Set(current.slots.map(s => s.target.parameterId)).size === 16);
  const missing = runtimePlayerMappingSlotIds.filter(id => !current.slots.some(s => s.slotId === id));
  check(same(missing, ["eye-smile", "body-y"]));
}

function verifySelection(before, after, plan, role) {
  const models = [plan[role].model, ...(role === "trackingHost" ? [plan.three] : [])];
  const recent = models.map(({ characterId, kind, modelId }) => ({ characterId, kind, modelId }));
  check(before.schemaVersion === "runtime-player-stage-selection-v1" &&
    same(after, { ...before, schemaVersion: "runtime-player-stage-selection-v2", recent }));
}

function verifyWindow(api, before, after, expected) {
  const parse = raw => {
    const result = api.parseRuntimePlayerWindowStateDocument(raw);
    check(result.ok && !result.warningMessages.length);
    return result.document;
  };
  const old = parse(before), next = parse(after);
  if (same(before, after)) return;
  check(same(Object.keys(before.windows).sort(), Object.keys(after.windows).sort()) &&
    same(next, after) && new Date(after.updatedAtIso).toISOString() === after.updatedAtIso &&
    (same(next.stageView, old.stageView) || same(next.stageView.transform, expected)) &&
    same({ ...before, windows: after.windows, updatedAtIso: after.updatedAtIso, stageView: after.stageView }, after));
}

export async function verifySaved(input) {
  let phase = "inventory";
  try {
    const { data, initial, plan } = input;
    const { changes, calibration } = inventory(input);
    const api = await readers();
    let unchanged = 0, selections = 0;
    const documents = [];
    for (const [name, before] of initial) {
      const change = changes.get(name);
      phase = change ? change.file === selection ? "selection" : "window" : "unchanged";
      const after = readFileSync(regular(join(data, name)));
      if (before.equals(after)) unchanged++;
      if (name.includes("/model-mapping-profiles/")) documents.push(JSON.parse(after));
      if (!change) check(before.equals(after));
      else if (change.file === selection) {
        verifySelection(JSON.parse(before), JSON.parse(after), plan, change.role);
        selections++;
      } else {
        const { model, framing } = plan[change.role];
        verifyWindow(api, JSON.parse(before), JSON.parse(after), framing[model.modelId]);
      }
    }
    check(selections === 2);
    phase = "calibration";
    if (initial.has(calibration)) {
      const store = new api.CalibrationStore(join(data, "slots", input.slots.trackingHost), plan.profile);
      check(await store.read());
    }
    phase = "mappings";
    mappingDocuments(documents, plan);
    return { ok: true, checked: initial.size, unchanged, selections, mappings: documents.length };
  } catch {
    throw new Error("Saved settings check failed (" + phase + ")");
  }
}
