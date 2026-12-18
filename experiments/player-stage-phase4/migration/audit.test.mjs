import assert from "node:assert/strict";
import test from "node:test";
import { activeProfile, audit, binding, mappingCheck, outputs, readers } from "./audit.mjs";

const api = await readers();

test("resolve views by kind and owner, independent of order or selection", () => {
  const characterId = Symbol();
  const two = { characterId, kind: "2d", modelId: Symbol() };
  const three = { characterId, kind: "3d", modelId: Symbol() };
  const registry = { characters: [{ characterId }], models: [three, two] };
  const selection = {
    migration: { state: "complete" }, selectedModelId: three.modelId,
    framing: new Map([[two.modelId, {}], [three.modelId, {}]])
  };
  const resolve = () => binding(registry, selection, ["2d", "3d"]);
  assert.deepEqual(resolve(), [two, three]);
  for (const override of [{ kind: "2d" }, { characterId: Symbol() }, { modelId: two.modelId }]) {
    registry.models[0] = { ...three, ...override };
    assert.throws(resolve);
  }
  registry.models[0] = three;
  selection.framing.delete(two.modelId);
  selection.framing.set(Symbol(), {});
  assert.throws(resolve);
  selection.framing = new Map([[two.modelId, {}], [three.modelId, {}]]);
  selection.selectedModelId = Symbol();
  assert.throws(resolve);
  selection.selectedModelId = two.modelId;
  selection.migration.state = "pending";
  assert.throws(resolve);
});

test("legacy view conversion accounts for zoom before comparing trial framing", () => {
  const view = api.parseRuntimePlayerStageViewTransform({
    zoomScale: 2, coordinateSpace: "stage-viewport-px-v1", pan: { x: 0, y: 0 }
  });
  assert.deepEqual(view, {
    zoomScale: 2, coordinateSpace: "stage-frame-center-v2", pan: { x: 540, y: 960 }
  });
});

test("no silent reassignment for missing, ambiguous, invalid or uncalibrated active profiles", () => {
  const profile = { profileId: Symbol(), calibration: {} };
  const document = { profiles: [profile], activeProfileId: profile.profileId };
  const parsed = { ok: true, document, warningMessages: [] };
  assert.equal(activeProfile(parsed), profile);
  assert.throws(() => activeProfile({ ...parsed, warningMessages: [Symbol()] }));
  assert.throws(() => activeProfile(api.parseInputProfileDocument({})));
  for (const override of [{ activeProfileId: Symbol() }, { profiles: [profile, profile] },
    { profiles: [{ ...profile, calibration: null }] }]) {
    assert.throws(() => activeProfile({ ...parsed, document: { ...document, ...override } }));
  }
});

test("reject stale profiles, partial loads, duplicate slots and unresolved external inputs", () => {
  const target = { parameterId: Symbol() };
  const slot = { slotId: Symbol(), enabled: true, target };
  const profile = { slots: [slot, { slotId: Symbol(), enabled: false, target: null }] };
  const result = { profile, state: "loaded", warningMessages: [] };
  assert.equal(mappingCheck(result, [target]), 2);
  for (const override of [{ state: "missing" }, { state: "read-failed" },
    { warningMessages: [Symbol()] }, { profile: { slots: [slot, slot] } }]) {
    assert.throws(() => mappingCheck({ ...result, ...override }, [target]));
  }
  assert.throws(() => mappingCheck(result, [{ parameterId: Symbol() }]));
});

test("absent outputs use Player's browser-only defaults, not explicit choices", async () => {
  const result = await outputs(api, import.meta.dirname, false);
  assert.deepEqual(result, {
    explicitBrowser: false, explicitSpout: false, matchesRole: true,
    explicitFrame: false, matchesTrialBaseline: false
  });
  assert.equal((await outputs(api, import.meta.dirname, true)).matchesRole, false);
});

test("an unreadable source only exposes a fixed diagnostic category", async () => {
  assert.deepEqual(await audit(undefined), { ok: false, phase: "roles" });
});
