import assert from "node:assert/strict";
import test from "node:test";
import { readers } from "./audit.mjs";
import { compare, request, verify } from "./normal.mjs";

const api = await readers();
const host = "slots/tracking-default/";
const partner = "slots/autonomous-default/";
const selection = "stage-selection/runtime-player.json";
const windowFile = "window-state/runtime-player.json";
const encode = value => Buffer.from(JSON.stringify(value));

function fixture() {
  const before = new Map();
  const view = api.createResetRuntimePlayerStageViewTransform();
  for (const role of [host, partner]) {
    const own = role === host;
    before.set(role + selection, encode({
      schemaVersion: "runtime-player-stage-selection-v1", migration: { state: "complete" },
      selectedModelId: own ? "a" : "c",
      framing: own ? { a: { ...view, zoomScale: 2 }, b: { ...view, zoomScale: 3 } } : { c: view }
    }));
    before.set(role + windowFile, encode({ ...api.createEmptyRuntimePlayerWindowStateDocument(),
      windows: { control: { bounds: { x: 1, y: 2, width: 30, height: 40 } } } }));
  }
  for (const name of [
    "character-registry.json", "character-registry.json.v1.bak", windowFile, "startup-state/old.json",
    host + ".legacy-adopted.json", host + "input-profiles/ifacialmocap/profiles.json",
    host + "model-mapping-profiles/a/b.json", host + "dynamics-tuning-profiles/a/c.json",
    partner + "physiology-profiles/a/d.json", partner + "speech-motions/a.json",
    partner + "speech-motion-archive/b.json", partner + "neutral-motions/c.json",
    host + "browser-source/browser-source-config.json", partner + "browser-source/browser-source-config.json",
    partner + "channel/channel-config.json", host + "outputs/frame.json",
    host + "outputs/browser.json", partner + "outputs/spout2.json"
  ]) before.set(name, encode({ example: name }));
  const after = new Map(before);
  const edit = (name, change) => {
    const value = JSON.parse(after.get(name));
    change(value);
    after.set(name, encode(value));
  };
  const run = (restored = true) => compare(api, before, after, restored);
  return { before, after, edit, run };
}

test("accept only fixed modes and suppress invalid argument details", async () => {
  for (const mode of ["before", "applied", "restored"]) assert.equal(request(["--" + mode]), mode);
  for (const args of [[], ["secret"], ["--before", "secret"], ["--restored", "--applied"]]) {
    assert.deepEqual(await verify(args), { ok: false, phase: "setup" });
  }
});

test("before launch require byte equality even for windows and selections", () => {
  const { before, after, run } = fixture();
  assert.deepEqual(run(false), { compared: before.size, windows: 0, selections: 0 });
  for (const [name, bytes] of before) {
    after.set(name, Buffer.concat([bytes, Buffer.from("\n")]));
    assert.throws(() => run(false), name);
    after.set(name, bytes);
  }
});

test("after launch permit equivalent selections, moved bounds and the active 2D window mirror", () => {
  const { before, after, edit, run } = fixture();
  edit(host + windowFile, value => {
    value.windows.control.bounds.y++;
    value.updatedAtIso = "later";
    value.stageView.transform.zoomScale = 2;
  });
  edit(partner + windowFile, value => { value.windows.control.bounds.width++; });
  after.set(host + selection, Buffer.concat([after.get(host + selection), Buffer.from("\n")]));
  assert.deepEqual(run(), { compared: before.size, windows: 2, selections: 1 });
});

test("reject changed roles, 3D framing, window policy, dropped bounds and malformed saves", () => {
  for (const [file, mutate] of [
    [selection, v => { v.selectedModelId = "c"; }], [selection, v => { v.selectedModelId = "b"; }],
    [selection, v => { v.framing.b.pan.x++; }], [selection, v => { delete v.framing.a; }],
    [selection, v => { v.migration.state = "unread"; }],
    [windowFile, v => { v.stageView.transform.zoomScale = 3; }],
    [windowFile, v => { v.stageEnvironment.alwaysOnTop = true; }],
    [windowFile, v => { v.stageMotion.settings.enabled = true; }],
    [windowFile, v => { v.stageMotion = null; }], [windowFile, v => { v.windows = {}; }],
    [windowFile, v => { v.windows.control.bounds.height = -1; }]
  ]) {
    const { edit, run } = fixture();
    edit(host + file, mutate);
    assert.throws(() => run());
  }
});

test("reject every deletion and byte changes outside the four role saves", () => {
  const { before, after, run } = fixture();
  for (const [name, bytes] of before) {
    after.delete(name);
    assert.throws(() => run(), name);
    if (![host + selection, host + windowFile, partner + selection, partner + windowFile].includes(name)) {
      after.set(name, Buffer.concat([bytes, Buffer.from(" ")]));
      assert.throws(() => run(), name);
    }
    after.set(name, bytes);
  }
});

test("reject new calibration, settings overrides and extra profiles", () => {
  for (const name of [host + "three-d-calibration/new.json", partner + "outputs/frame.json",
    partner + "input-profiles/ifacialmocap/profiles.json", host + "channel/channel-config.json",
    "model-mapping-profiles/a/extra.json"]) {
    const { after, run } = fixture();
    after.set(name, encode({}));
    assert.throws(() => run(), name);
  }
});
