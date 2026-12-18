import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { readers } from "./audit.mjs";
import { compareSwitch, verify, verifyCandidate } from "./switch.mjs";
import { activeFile, frame } from "../verify/runtime/guard.mjs";

const api = await readers();
const host = "slots/tracking-default/";
const partner = "slots/autonomous-default/";
const selection = "stage-selection/runtime-player.json";
const windowFile = "window-state/runtime-player.json";
const registry = "character-registry.json";
const encode = value => Buffer.from(JSON.stringify(value));
const view = api.createResetRuntimePlayerStageViewTransform();
const two = { ...view, zoomScale: 2 };
const three = { ...view, zoomScale: 3 };

function fixture() {
  const expected = new Map([
    [registry, encode({ version: 2, characters: [{ characterId: "x" }, { characterId: "y" }],
      models: [
        { modelId: "a", characterId: "x", kind: "2d" },
        { modelId: "b", characterId: "x", kind: "3d", directoryPath: join("avatar-player-model", "remie") },
        { modelId: "c", characterId: "y", kind: "2d" }
      ] })],
    [host + activeFile, encode({ activeProfileId: "p", profiles: [
      { profileId: "p", source: "ifacialmocap", transport: "udp", calibration: {} }
    ] })],
    [host + "outputs/frame.json", encode({ version: 1, frame })],
    [host + "model-mapping-profiles/a/b.json", encode({})],
    [partner + "channel/channel-config.json", encode({})]
  ]);
  for (const role of [host, partner]) {
    const own = role === host;
    expected.set(role + selection, encode({ migration: { state: "complete" },
      selectedModelId: own ? "a" : "c", framing: own ? { a: two, b: three } : { c: view } }));
    expected.set(role + windowFile, encode({ ...api.createEmptyRuntimePlayerWindowStateDocument(),
      windows: { control: { bounds: { x: 10, y: 10, width: 30, height: 40 } } } }));
    expected.set(role + "outputs/spout2.json", encode({ version: 1, enabled: own }));
    expected.set(role + "outputs/browser.json", encode({ version: 1, enabled: !own }));
  }
  const current = new Map(expected);
  function edit(name, change) {
    const value = JSON.parse(current.get(name));
    change(value);
    current.set(name, encode(value));
  }
  return { expected, current, edit, run: mode => compareSwitch(api, expected, current, mode),
    select: id => edit(host + selection, value => { value.selectedModelId = id; }) };
}

test("reject overrides and unapproved reference settings without diagnostics", async () => {
  for (const args of [[], ["--3d", "--2d"], ["--2d", "private"], ["private"]]) {
    assert.deepEqual(await verify(args), { ok: false, phase: "setup" });
  }
  assert.throws(() => verifyCandidate(fixture().expected));
});

test("require exactly the requested model and leave both snapshots intact", () => {
  const { expected, current, select, run } = fixture();
  assert.deepEqual(run("2d"), { compared: expected.size, selections: 0, windows: 0 });
  assert.throws(() => run("3d"));
  select("b");
  assert.deepEqual(run("3d"), { compared: expected.size, selections: 1, windows: 0 });
  assert.throws(() => run("2d"));
  assert.equal(JSON.parse(expected.get(host + selection)).selectedModelId, "a");
  assert.equal(JSON.parse(current.get(host + selection)).selectedModelId, "b");
  for (const id of ["c", "unknown", null]) {
    select(id);
    assert.throws(() => run("3d"));
  }
});

test("require the 3D model to belong to the original host", () => {
  const { expected, current, select, edit, run } = fixture();
  edit(registry, value => { value.models[1].characterId = "y"; });
  expected.set(registry, current.get(registry));
  select("b");
  assert.throws(() => run("3d"));
});

test("3D permits either approved window mirror and keeps W3 window protections", () => {
  for (const transform of [two, three]) {
    const { expected, edit, run, select } = fixture();
    select("b");
    edit(host + windowFile, value => { value.stageView.transform = transform; });
    assert.deepEqual(run("3d"), { compared: expected.size, windows: 1, selections: 1 });
    edit(host + windowFile, value => { value.stageEnvironment.alwaysOnTop = true; });
    assert.throws(() => run("3d"));
  }
});

test("reject unrelated selection, framing, window and settings changes in 3D", () => {
  for (const [name, mutate] of [
    [host + selection, v => { v.framing.a.pan.x++; }],
    [host + selection, v => { v.framing.b.zoomScale++; }],
    [host + selection, v => { v.migration.state = "unread"; }],
    [partner + selection, v => { v.selectedModelId = "a"; }],
    [host + windowFile, v => { v.stageView.transform.zoomScale = 4; }],
    [partner + windowFile, v => { v.windows = {}; }],
    [host + activeFile, v => { v.profiles[0].calibration.changed = true; }],
    [host + "outputs/spout2.json", v => { v.enabled = false; }],
    [partner + "outputs/browser.json", v => { v.enabled = false; }],
    [partner + "channel/channel-config.json", v => { v.changed = true; }]
  ]) {
    const { select, edit, run } = fixture();
    select("b");
    edit(name, mutate);
    assert.throws(() => run("3d"), name);
  }
  const { select, current, run } = fixture();
  select("b");
  current.set(host + "three-d-calibration/new.json", encode({}));
  assert.throws(() => run("3d"));
  current.delete(host + "three-d-calibration/new.json");
  current.delete(host + "model-mapping-profiles/a/b.json");
  assert.throws(() => run("3d"));
});
