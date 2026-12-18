import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { readers } from "../../migration/audit.mjs";
import { activeFile, approvedSource, browserFile, channelFile, createRun, digest, frame, inputs, json, pinCalibration,
  makeEndpoints, neutralClips, permitted, prepare, readPlan, restored, validatePackage, verifyEndpoints } from "./guard.mjs";
import { launchOptions, summaryLine } from "./run.mjs";
import { inputReady, outputReady, ownerPid, round } from "./scenario.mjs";

const hash = digest("synthetic");
const normal = [17308, 53555, 17310].map(preferredPort => ({ preferredPort, token: "A".repeat(43) }));
const endpoints = () => makeEndpoints([53001, 53002, 53003], normal);
const tracking = "slots/tracking-default/";
const autonomous = "slots/autonomous-default/";
const serialize = item => Buffer.from(JSON.stringify(item));
const selection = "stage-selection/runtime-player.json";

function fixture() {
  const data = new Map();
  const models = [
    { characterId: "1", modelId: "a", kind: "2d" },
    { characterId: "1", modelId: "b", kind: "3d", directoryPath: join("avatar-player-model", "remie") },
    { characterId: "2", modelId: "c", kind: "2d" }
  ];
  data.set("character-registry.json", serialize({ version: 2, characters: [{}, {}], models }));
  data.set(tracking + activeFile, serialize({ activeProfileId: "sample",
    profiles: [{ profileId: "sample", transport: "udp", source: "ifacialmocap" }] }));
  data.set(tracking + "outputs/frame.json", serialize({ version: 1, frame }));
  for (const root of [tracking, autonomous]) {
    const host = root === tracking;
    data.set(root + selection, serialize({ migration: { state: "complete" }, selectedModelId: host ? "a" : "c",
      framing: host ? { a: {}, b: {} } : { c: {} } }));
    data.set(root + "window-state/runtime-player.json", serialize({
      windows: {}, stageView: { transform: {} }, stageMotion: {}, stageEnvironment: {}
    }));
    data.set(root + "outputs/spout2.json", serialize({ version: 1, enabled: host }));
    data.set(root + "outputs/browser.json", serialize({ version: 1, enabled: !host }));
  }
  return data;
}

test("Only explicit run with two UUIDs and two hash pins selects the inspection and probe roots", () => {
  const args = ["--run", randomUUID(), hash, randomUUID(), hash];
  const result = inputs(args);
  assert.equal(result.replay, false);
  assert.equal(inputs(args.with(0, "--replay")).replay, true);
  assert(result.inspection.endsWith(join("deploy", args[1], "inspection")));
  assert(result.source.endsWith(join("migration", args[3], "probe/data")));
  for (const malformed of [[], args.slice(1), [...args, "unexpected"], args.with(0, "--other"), args.with(1, "../dist"),
    args.with(3, "tracking-default"), args.with(2, ""), args.with(4, "invalid")]) {
    assert.throws(() => inputs(malformed));
  }
});

test("Inspection must pin the isolated native files and match every packed file", () => {
  const parts = count => Object.fromEntries(Array.from({ length: count }, (_, i) => ["f" + i, hash]));
  const files = { "Runtime Player.exe": hash, "resources/app.asar": hash };
  const manifest = { files, registry: "isolated", productionManifestSha256: hash,
    isolatedManifestSha256: "d6f597c329da9be755f8353602bd60fbdae5ade888c4ee1c019fbe4675f25e65",
    sha256: { exe: hash, asar: hash }, spout2: parts(2), stage3d: parts(130) };
  for (const kind of ["stage3d", "spout2"]) {
    for (const file of Object.keys(manifest[kind])) files["resources/" + kind + "/" + file] = hash;
  }
  validatePackage(manifest, files);
  for (const delta of [{ registry: "production" }, { isolatedManifestSha256: hash }, { spout2: parts(1) },
    { stage3d: parts(129) }, { sha256: { exe: hash, asar: digest("changed") } }]) {
    assert.throws(() => validatePackage({ ...manifest, ...delta }, files));
  }
  assert.throws(() => validatePackage(manifest, { ...files, extra: hash }));
});

test("Only migration input may be copied and both roles must match their saved selections and outputs", () => {
  const data = fixture();
  assert([...data.keys()].every(permitted));
  for (const path of [browserFile, channelFile, "slot.lock", "Cache/test", "three-d-calibration/id.json",
    "model-mapping-profiles/../a.json", "startup-state/runtime-player-startup.json"]) {
    assert.equal(permitted(tracking + path), false);
    assert.equal(permitted(autonomous + path), false);
  }
  assert.equal(readPlan(data).three.kind, "3d");
  for (const [file, wrong] of [[tracking + "outputs/browser.json", { version: 1, enabled: true }],
    [autonomous + "outputs/spout2.json", { version: 1, enabled: true }],
    [tracking + selection, JSON.parse(data.get(autonomous + selection))],
    [tracking + "outputs/frame.json", { version: 1, frame: { ...frame, pixelHeight: 1920 } }],
    [tracking + activeFile, { activeProfileId: "sample", profiles: [{ profileId: "sample",
      transport: "udp", source: "ifacialmocap", iphoneHost: "unwanted" }] }]]) {
    assert.throws(() => readPlan(new Map(data).set(file, serialize(wrong))));
  }
});

test("Ports and credentials exclude the normal custom endpoints, fixed defaults, UDP and each other", () => {
  const fresh = endpoints();
  for (const preferredPort of [17308, 17309, 17310, 49983, 53555, 53002, 70000]) {
    assert.throws(() => verifyEndpoints(fresh.with(0, { ...fresh[0], preferredPort }), normal));
  }
  for (const token of [normal[0].token, fresh[1].token, "invalid"]) {
    assert.throws(() => verifyEndpoints(fresh.with(0, { ...fresh[0], token }), normal));
  }
});

test("Observation logs reject nested endpoints, arbitrary strings and invalid measurements", () => {
  assert.equal(JSON.parse(summaryLine("exit", { role: "trackingHost", unlocked: true })).summary.unlocked, true);
  assert.throws(() => summaryLine("ready", { status: { channel: endpoints()[2] } }));
  assert.throws(() => summaryLine("initial", { model: "synthetic" }));
  assert.throws(() => summaryLine("three", { frameCount: NaN }));
});

test("Only neutral clips contribute to the display bounds and no motion is logged", () => {
  const entries = fixture();
  const motion = { mode: "temporary", clip: { stage: { y: [[0, 3]] } }, stageAxes: { y: "relative" } };
  const asset = serialize({ ...motion, id: "unused", description: "excluded" });
  entries.set(autonomous + "neutral-motions/a.json", asset);
  entries.set(autonomous + "speech-motions/b.json", asset);
  assert.deepEqual(neutralClips(entries), [motion]);
  assert.throws(() => summaryLine("initial", { clips: neutralClips(entries) }));
});

test("Synthetic copy retains source bytes, uses separate slots, rejects tamper and detects loss after exit", () => {
  const run = createRun();
  const source = join(run, "synthetic");
  const entries = fixture();
  for (const [name, bytes] of entries) {
    mkdirSync(dirname(join(source, name)), { recursive: true });
    writeFileSync(join(source, name), bytes, { flag: "wx" });
  }
  const data = digest(JSON.stringify([...entries.keys()].sort().map(p => [p, digest(entries.get(p))])));
  const ctx = prepare(run, approvedSource({ source, data }), endpoints());
  restored(ctx, true);
  restored(ctx, false);
  assert.notEqual(ctx.slots.trackingHost, ctx.slots.autonomousHost);
  const options = role => launchOptions({ ...ctx, dir: run, appDir: "synthetic" }, role);
  const first = options("trackingHost"), second = options("autonomousHost");
  assert(first.args[0] === second.args[0] && first.args[1] !== second.args[1]);
  assert(first.env.STAGE_TEST_FRAME_TIMES && !second.env.STAGE_TEST_FRAME_TIMES && !first.env.STAGE_TOKEN);
  assert.throws(() => options("ordinary"));
  const slot = join(ctx.data, "slots", ctx.slots.trackingHost);
  assert(!existsSync(join(slot, channelFile)) && !existsSync(join(ctx.data, "slots/tracking-default")));
  const selected = join(slot, selection);
  writeFileSync(selected, serialize({ ...json(selected), selectedModelId: "b" }));
  assert.throws(() => restored(ctx, false));
  approvedSource({ source, data });
  writeFileSync(join(source, tracking + activeFile), "{}");
  assert.throws(() => approvedSource({ source, data }));
});

test("Only replay admits one new valid calibration for the active profile and pins it across restart", async () => {
  const api = await readers();
  const data = fixture();
  for (const prefix of [tracking, autonomous]) {
    data.set(prefix + "window-state/runtime-player.json", serialize({
      schemaVersion: "runtime-player-window-state-v1", windows: {},
      stageView: { transform: { coordinateSpace: "stage-viewport-px-v1", pan: { x: 0, y: 0 }, zoomScale: 1 } }
    }));
  }
  const ctx = prepare(createRun(), data, endpoints());
  const slot = join(ctx.data, "slots", ctx.slots.trackingHost);
  const window = join(slot, "window-state/runtime-player.json");
  writeFileSync(window, serialize(api.parseRuntimePlayerWindowStateDocument(json(window)).document));
  restored(ctx, false, api);
  const file = join(slot, "three-d-calibration", digest("sample") + ".json");
  mkdirSync(dirname(file));
  const zero = { x: 0, y: 0, z: 0 };
  const pose = { headDeg: zero, positionM: zero, leftEyeDeg: zero, rightEyeDeg: zero };
  const save = (profileId, pose) => writeFileSync(file, serialize({ version: 1, profileId, pose }));
  save("foreign", pose);
  await assert.rejects(pinCalibration(ctx, "sample", api));
  save("sample", {});
  await assert.rejects(pinCalibration(ctx, "sample", api));
  save("sample", pose);
  assert.throws(() => restored(ctx, false, api));
  await pinCalibration(ctx, "sample", api);
  restored(ctx, false, api);
  save("sample", { ...pose, headDeg: { ...zero, x: 0.1 } });
  assert.throws(() => restored(ctx, false, api));
});

test("Verify live outputs, idle saved input, restored mapping and unsaved 3D alignment", () => {
  const slot = "test-" + randomUUID();
  const on = { enabled: true, state: "running" }, off = { enabled: false, state: "stopped" };
  const outputs = { frame, senderName: "RiggingLab-Stage-" + slot, browser: off, spout2: on };
  const browser = { bindAddress: "127.0.0.1", state: "stopped", port: null,
    browserSourceUrl: null, connectedClientCount: 0 };
  assert(outputReady({ outputs, browser }, slot, null));
  assert(!outputReady({ outputs, browser: { ...browser, port: 17308 } }, slot, null));
  assert(!outputReady({ outputs: { ...outputs, browser: on }, browser }, slot, null));
  const web = { browser: { ...browser, port: 53002, state: "running", browserSourceUrl: "synthetic" },
    outputs: { ...outputs, browser: on, spout2: off } };
  assert(outputReady(web, slot, 53002));
  assert(!outputReady(web, slot, 53003));
  assert(!outputReady({ ...web, outputs: { ...web.outputs, spout2: on } }, slot, 53002));
  const state = { input: { connectionState: "idle", packetCount: 0 },
    profile: { activeProfileId: "a", profileMode: "saved", temporaryDefaultsActive: false },
    mapping: { status: "ready", profileStatus: { kind: "restored" },
      mappedSlotCount: 1, runtimeExport: { packageRevision: 2242 } } };
  assert(inputReady(state, "a", "2d"));
  assert(!inputReady(state, "b", "2d"));
  assert(!inputReady(state, "a", "3d"));
  state.profile.threeDCalibration = { profileId: "a", phase: "uncalibrated", tracking: "offline", valid: false };
  assert(inputReady(state, "a", "3d"));
  state.input.connectionState = "listening";
  assert(!inputReady(state, "a", "3d"));
  assert.equal(ownerPid([{ role: "unity", pid: 3 }, { role: "inspect", pid: 4 }], "3d"), 3);
  assert.throws(() => ownerPid([{ role: "sender", pid: 1 }, { role: "unity", pid: 3 }], "2d"));
});

function fake(log, failure) {
  return {
    async player(role, action) {
      log.push("open " + role);
      try { await action(role); }
      finally { log.push("close " + role); }
    },
    async openPartner() {
      return { check: step => log.push("peer " + step), close: () => log.push("peer off") };
    },
    async openHost() {
      return { mark: step => log.push(step), check: step => {
        if (step === failure) throw Error("injected");
        log.push(step);
      }, close: () => log.push("host off") };
    },
    validate: () => 42,
    async switchModel(player, kind, mark) { await mark(); log.push("show " + kind); },
    record() {}
  };
}

test("Both launches, ordered switches, partner continuity, clean exit and restart", async () => {
  const log = [];
  await round(fake(log), false);
  await round(fake(log), true);
  const start = ["open autonomousHost", "open trackingHost"];
  const end = ["close trackingHost", "host off", "peer off", "close autonomousHost"];
  assert.deepEqual(log, [...start, "initial", "peer initial", "switch3d", "show 3d", "three", "peer three",
    "switch2d", "show 2d", "returned", "peer returned", ...end, ...start, "restart", "peer restart", ...end]);
  const failed = [];
  await assert.rejects(round(fake(failed, "three"), false), /injected/);
  assert.deepEqual(failed.slice(-4), end);
});
