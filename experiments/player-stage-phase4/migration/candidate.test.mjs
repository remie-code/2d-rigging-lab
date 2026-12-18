import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { readers } from "./audit.mjs";
import { changes, stageViews, validateAudit, verifyRegistry } from "./candidate.mjs";
import { remieDirectory } from "./remie.mjs";

const api = await readers();
const tracking = "slots/tracking-default";
const autonomous = "slots/autonomous-default";
const selected = "/stage-selection/runtime-player.json";
const registry = "character-registry.json";
const sha = text => createHash("sha256").update(text).digest("hex");

function example() {
  const host = { characterId: "owner", modelId: "old", directoryPath: "original", packageId: "shared", kind: "2d" };
  const body = { characterId: "owner", modelId: "new", directoryPath: remieDirectory, packageId: "bundle", kind: "3d" };
  const other = { characterId: "guest", modelId: "other", directoryPath: "partner", packageId: "shared", kind: "2d",
    name: "legacy" };
  const view = x => api.parseRuntimePlayerStageViewTransform({
    coordinateSpace: "stage-viewport-px-v1", zoomScale: 2, pan: { x, y: 0 }
  });
  const plan = {
    host, before: { revision: 5 }, partner: "partner", source: { packageId: "shared", packageDisplayName: "legacy" },
    copy: { modelId: "trial-2" }, three: { modelId: "trial-3", packageId: "bundle" },
    views: { framing: new Map([["trial-3", view(3)], ["trial-2", view(2)]]) }, partnerView: view(1)
  };
  const current = {
    revision: 8, models: [structuredClone(host), body, other],
    characters: [{ characterId: "owner", name: "Remie" }, { characterId: "guest", name: "チャッピー" }]
  };
  return { plan, current };
}

test("replaying the mapping keeps all UUIDs and assigns normalized views by kind, never by order", () => {
  const { plan, current } = example();
  const initial = JSON.stringify(current);
  function replay() {
    const { body, other } = verifyRegistry(plan, current);
    return stageViews(plan, body, other);
  }
  const first = replay();
  assert.deepEqual(first, replay());
  assert.equal(JSON.stringify(current), initial);
  assert.deepEqual(first.map(([slot, view]) => [slot, view.selectedModelId, view.migration.state]),
    [[tracking, "old", "complete"], [autonomous, "other", "complete"]]);
  const normalized = x => ({ coordinateSpace: "stage-frame-center-v2", zoomScale: 2, pan: { x, y: 960 } });
  assert.deepEqual(Object.fromEntries(first[0][1].framing), { old: normalized(542), new: normalized(543) });
  assert.deepEqual(Object.fromEntries(first[1][1].framing), { other: normalized(541) });
});

test("reject wrong paths despite equal 2D package IDs, different owners, duplicate or trial IDs and wrong kinds", () => {
  const { plan, current } = example();
  for (const [index, override] of [
    [0, { modelId: "replaced" }], [0, { directoryPath: "partner" }],
    [1, { characterId: "guest" }], [1, { kind: "2d" }], [1, { directoryPath: "trial" }],
    [1, { packageId: "other" }], [1, { modelId: "old" }], [1, { modelId: "trial-3" }],
    [2, { characterId: "owner" }], [2, { directoryPath: "original" }], [2, { packageId: "unknown" }]
  ]) {
    const invalid = structuredClone(current);
    Object.assign(invalid.models[index], override);
    assert.throws(() => verifyRegistry(plan, invalid));
  }
});

test("reject audit drift before copying or creating an output", () => {
  const route = (explicit, frame) => ({ matchesRole: true, explicitBrowser: explicit, explicitSpout: explicit,
    explicitFrame: frame, matchesTrialBaseline: frame });
  const report = {
    ok: true, registry: { adoptionMarker: true, rootStartupMatchesTracking: false },
    views: { trackingLegacy: true, autonomousLegacy: true, trialSelected2d: true, normalized2dEqual: false },
    input: { parsedProfiles: 5, readySections: 4, active3dSaved: false, trialProfilesPresent: false,
      mappingSlots: 16, dynamicsLinked: false, physiologyLinked: false },
    tracking: route(true, false), autonomous: route(false, false), trial: route(true, true)
  };
  validateAudit(report);
  for (const [section, fields] of Object.entries(report)) {
    for (const [key, value] of Object.entries(fields)) {
      const drift = structuredClone(report);
      drift[section][key] = typeof value === "boolean" ? !value : 0;
      assert.throws(() => validateAudit(drift));
    }
  }
  assert.throws(() => validateAudit({ ok: false }));
});

test("only seven deltas are allowed, with byte-exact recovery of the original inventory", () => {
  const preserved = [tracking + "/window-state/runtime-player.json", tracking + "/input-profiles/ifacialmocap/profiles.json",
    tracking + "/model-mapping-profiles/group/profile.json", autonomous + "/channel/channel-config.json",
    autonomous + "/browser-source/browser-source-config.json", "unrelated"];
  const before = { files: new Map([[registry, sha("v1")], [tracking + selected, sha("old")],
    ...preserved.map(path => [path, sha("unchanged")])]), dirs: new Set(["empty"]) };
  const after = structuredClone(before);
  after.files.set(registry, sha("v2"));
  after.files.set(tracking + selected, sha("new"));
  after.files.set(registry + ".v1.bak", sha("v1"));
  for (const file of [tracking + "/outputs/frame.json", autonomous + selected,
    autonomous + "/outputs/browser.json", autonomous + "/outputs/spout2.json"]) after.files.set(file, sha(file));
  const { files } = JSON.parse(changes(before, after));
  assert.equal(files.length, 7);
  assert.equal(files.filter(entry => entry.before === null).length, 5);
  const restored = structuredClone(after);
  for (const entry of files) {
    assert.equal(entry.after, restored.files.get(entry.path));
    if (entry.before === null) restored.files.delete(entry.path);
    else restored.files.set(entry.path, entry.before);
  }
  assert.deepEqual(restored, before);
  for (const file of [...preserved, registry + ".v1.bak", "unexpected"]) {
    const corrupt = structuredClone(after);
    corrupt.files.set(file, sha("damage"));
    assert.throws(() => changes(before, corrupt));
  }
  after.dirs.delete("empty");
  assert.throws(() => changes(before, after));
});
