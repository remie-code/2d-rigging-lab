import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { join } from "node:path";
import test from "node:test";
import { readers } from "./audit.mjs";
import { compare, request } from "./restore.mjs";

const api = await readers();
const first = "11111111-1111-4111-8111-111111111111";
const second = "22222222-2222-4222-8222-222222222222";
const host = "slots/test-" + second + "/";
const partner = "slots/test-" + first + "/";
const selection = "stage-selection/runtime-player.json";
const windowFile = "window-state/runtime-player.json";
const active = "input-profiles/ifacialmocap/profiles.json";
const encode = value => Buffer.from(JSON.stringify(value));
const vector = { x: 0, y: 0, z: 0 };
const range = { min: vector, max: vector, neutral: vector };
const profileId = "synthetic";
const pose = { headDeg: vector, positionM: vector, leftEyeDeg: vector, rightEyeDeg: vector };
const calibration = "three-d-calibration/" + createHash("sha256").update(profileId).digest("hex") + ".json";

function memory(entries) {
  const names = prefix => [...entries.keys()].filter(name => name.startsWith(prefix)).sort();
  return {
    names,
    list: dir => {
      const prefix = dir && !dir.endsWith("/") ? dir + "/" : dir;
      return [...new Set(names(prefix).map(name => name.slice(prefix.length).split("/")[0]))];
    },
    read: name => {
      const bytes = entries.get(name);
      if (!bytes) throw Error("Missing or forbidden read " + name);
      return bytes;
    }
  };
}

function fixture() {
  const source = new Map();
  const result = new Map();
  const models = [
    { modelId: "a", characterId: "x", kind: "2d" },
    { modelId: "b", characterId: "x", kind: "3d", directoryPath: join("avatar-player-model", "remie") },
    { modelId: "c", characterId: "y", kind: "2d" }
  ];
  source.set("character-registry.json", encode({ version: 2, models,
    characters: [{ characterId: "x" }, { characterId: "y" }] }));
  const tracking = "slots/tracking-default/";
  const autonomous = "slots/autonomous-default/";
  source.set(tracking + active, encode({ schemaVersion: "runtime-player-input-profiles-v1",
    activeProfileId: profileId, profiles: [{ profileId, displayName: "example", createdAtIso: "time",
      updatedAtIso: "time", source: "ifacialmocap", transport: "udp", calibration: {
        headRotationEulerDeg: range, eyes: { ...range, blinkLeftMin: 0, blinkLeftMax: 1,
          blinkRightMin: 0, blinkRightMax: 1 }, mouth: { jawOpenMin: 0, jawOpenMax: 1, smileMin: 0, smileMax: 1 }
      } }] }));
  source.set(tracking + "outputs/frame.json", encode({ version: 1,
    frame: { logicalWidth: 1620, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1280 } }));
  const view = api.createResetRuntimePlayerStageViewTransform();
  for (const root of [tracking, autonomous]) {
    const own = root === tracking;
    source.set(root + selection, encode({ schemaVersion: "runtime-player-stage-selection-v1",
      migration: { state: "complete" }, selectedModelId: own ? "a" : "c",
      framing: own ? { a: view, b: { ...view, zoomScale: 2 } } : { c: view } }));
    source.set(root + "outputs/browser.json", encode({ version: 1, enabled: !own }));
    source.set(root + "outputs/spout2.json", encode({ version: 1, enabled: own }));
    source.set(root + windowFile, encode({ ...api.createEmptyRuntimePlayerWindowStateDocument(),
      windows: { control: { bounds: { x: 0, y: 0, width: 20, height: 30 } } } }));
  }
  for (const path of ["model-mapping-profiles/model/a", "model-mapping-profiles/model/b",
    "dynamics-tuning-profiles/model/d"]) source.set(tracking + path + ".json", encode({ path }));
  for (const path of ["physiology-profiles/model/p", "neutral-motions/n", "speech-motions/s",
    "speech-motion-archive/a"]) source.set(autonomous + path + ".json", encode({ path }));
  for (const [path, bytes] of source) result.set(path.replace(tracking, host).replace(autonomous, partner), bytes);
  for (const path of ["browser-source/browser-source-config.json", "channel/channel-config.json", "Cache/secret"]) {
    result.set(partner + path, null);
  }
  const edit = (name, mutate) => {
    const value = JSON.parse(result.get(name));
    mutate(value);
    result.set(name, encode(value));
  };
  return { source, result, edit, run: calibrated => compare(api, memory(source), memory(result), calibrated) };
}

test("accept only fixed UUID roots and an explicit calibration flag", () => {
  const args = [first, second];
  assert(request(args).probe.endsWith(join("migration", first, "probe/data")));
  assert(request(args).data.endsWith(join("verify", second, "data")));
  assert.equal(request(args).calibrated, false);
  assert.equal(request([...args, "--calibrated"]).calibrated, true);
  for (const bad of [[], [first], ["../", second], [first, "tracking-default"], [...args, "--run"],
    [...args, "--calibrated", "--calibrated"]]) assert.throws(() => request(bad));
});

test("resolve roles by saved models and compare normalized windows without reading private stores", () => {
  const { run, edit, source, result } = fixture();
  edit(host + windowFile, value => {
    value.windows.control.bounds.x++;
    value.updatedAtIso = "later";
    value.stageView.transform.zoomScale++;
    delete value.stageMotion;
    delete value.stageEnvironment;
  });
  result.set(host + selection, Buffer.concat([result.get(host + selection), Buffer.from("\n")]));
  assert.deepEqual(run(), { ok: true, compared: source.size, mappings: 2, calibrated: false });
});

test("reject lost or byte-changed settings, even whitespace in a secondary mapping", () => {
  const { run, result } = fixture();
  for (const [path, bytes] of [...result]) {
    if (!bytes) continue;
    result.delete(path);
    assert.equal(run().ok, false, path);
    if (!path.endsWith(selection) && !path.endsWith(windowFile)) {
      result.set(path, Buffer.concat([bytes, Buffer.from(" ")]));
      assert.equal(run().ok, false, path);
    }
    result.set(path, bytes);
  }
});

test("reject ambiguous slots, a 3D selection, changed views and changed or invalid window settings", () => {
  for (const [file, mutate] of [
    [selection, v => { v.selectedModelId = "c"; }], [selection, v => { v.selectedModelId = "b"; }],
    [selection, v => { v.framing.b.pan.x++; }], [windowFile, v => { v.stageEnvironment.alwaysOnTop = true; }],
    [windowFile, v => { v.stageMotion.settings.enabled = true; }], [windowFile, v => { v.stageMotion = null; }],
    [windowFile, v => { v.windows = {}; }]
  ]) {
    const { edit, run } = fixture();
    edit(host + file, mutate);
    assert.equal(run().ok, false);
  }
});

test("reject extra stores, overrides, stale locks and malformed files without disclosing details", () => {
  for (const path of ["slots/tracking-default/a", host + "slot.lock", partner + active,
    partner + "outputs/frame.json", partner + "speech-motion-archive/extra.json", host + "startup-state/a",
    host + "dynamics-tuning-profiles/x/new.json", partner + "physiology-profiles/y/new.json",
    host + "model-mapping-profiles/x/new.json", "input-profiles/new.json", host + selection]) {
    const { result, run } = fixture();
    result.set(path, Buffer.from("private"));
    assert.match(JSON.stringify(run()), /^\{"ok":false,"phase":"(slots|additionalSettings)"\}$/);
  }
});

test("a replay requires exactly one valid pose under the active host profile hash", () => {
  const { result, run } = fixture();
  const record = { version: 1, profileId, pose };
  assert.equal(run(true).ok, false);
  result.set(host + calibration, encode(record));
  assert.equal(run().ok, false);
  assert.equal(run(true).ok, true);
  for (const path of [partner + calibration, host + "three-d-calibration/other.json"]) {
    result.set(path, encode(record));
    assert.equal(run(true).ok, false);
    result.delete(path);
  }
  for (const change of [{ version: 2 }, { profileId: "other" }, { pose: { ...pose, headDeg: {} } }]) {
    result.set(host + calibration, encode({ ...record, ...change }));
    assert.deepEqual(run(true), { ok: false, phase: "calibration" });
  }
});
