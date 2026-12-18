import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browserFile, channelFile, digest, json, roles } from "../../player-stage-phase4/verify/runtime/guard.mjs";
import { identity, adapter, mappingCounts, stageSize } from "./adapter.mjs";
import { baselinePins, checkIsolation, createRun, inputs, launchOptions, network, prepare, scope, validateNetwork } from "./guard.mjs";
import { openHost } from "./host.mjs";
import { compareFrames } from "./obs.mjs";
import { masked, openPartner, previewResume } from "./partner.mjs";
import { replayRound, round } from "./scenario.mjs";

const excluded = [17308, 17309, 17310, 49983, 13127, 13128, 55443];
const args = ["--run", randomUUID(), digest("candidate"), ...baselinePins.slice(2), "--exclude=" + excluded.join(",")];

test("reject unpinned source, arbitrary paths, missing inventory and legacy/candidate confusion", () => {
  assert.equal(inputs(args).baseline, false);
  assert.equal(inputs(args.with(0, "--replay")).replay, true);
  assert.equal(inputs(args.with(0, "--replay")).firstOnly, false);
  assert.equal(inputs([...args.with(0, "--replay"), "--first-only"]).firstOnly, true);
  assert.equal(inputs(args.with(0, "--obs")).standard, false);
  assert.equal(inputs([...args.with(0, "--obs"), "--standard-senders"]).standard, true);
  assert.equal(inputs(["--legacy-replay", ...baselinePins, args.at(-1)]).baseline, true);
  for (const bad of [args.slice(0, 5), args.with(0, "--legacy-replay"), args.with(0, "--other"),
    [...args, "--first-only"], ["--legacy-replay", ...baselinePins, args.at(-1), "--first-only"],
    [...args, "--standard-senders"], [...args.with(0, "--replay"), "--standard-senders"],
    [...args.with(0, "--replay"), "--first-only", "--first-only"],
    args.with(1, "../dist"), args.with(2, ""), args.with(3, randomUUID()), args.with(4, digest("untrusted")),
    args.with(5, "--exclude=17308,17309,17310,49983"), args.with(5, args.at(-1) + ",99999"),
    ["--run", ...baselinePins, args.at(-1)]])
    assert.throws(() => inputs(bad));
});

test("four distinct ports exclude all supplied values and TCP tokens cannot be shared", () => {
  const net = network(excluded);
  for (const receivePort of [...excluded, -1, 65536, 50000, net.endpoints[0].preferredPort])
    assert.throws(() => validateNetwork({ ...net, receivePort }));
  for (const delta of [{ token: net.endpoints[1].token }, { preferredPort: 55443 }, { token: "secret" },
    { schemaVersion: net.endpoints[2].schemaVersion }]) {
    const endpoints = net.endpoints.with(0, { ...net.endpoints[0], ...delta });
    assert.throws(() => validateNetwork({ ...net, endpoints }));
  }
});

function fixture() {
  const run = createRun();
  const entries = new Map(["tracking-default", "autonomous-default"].map(name =>
    ["slots/" + name + "/outputs/browser.json", Buffer.from("{}")]));
  const ctx = prepare(run, entries, network(excluded));
  const dir = join(run, "first");
  mkdirSync(dir);
  return { ...ctx, dir, appDir: "synthetic", mode: "--run" };
}

test("each slot receives safe settings before either launch and tampering blocks even the other role", () => {
  const ctx = fixture();
  const { slots, data, receivePort } = ctx;
  assert.notEqual(slots.trackingHost, slots.autonomousHost);
  for (const [i, role] of roles.entries()) {
    const slot = join(data, "slots", slots[role]);
    assert.deepEqual(json(join(slot, "input-preferences.json")), {
      version: 1, autoReceive: false, motionMirror: true, iphoneHost: "", receivePort
    });
    assert.deepEqual(json(join(slot, "channel/auto-open.json")), { version: 1, enabled: i === 1 });
    assert.deepEqual(json(join(slot, browserFile)), ctx.endpoints[i]);
    if (i) assert.deepEqual(json(join(slot, channelFile)), ctx.endpoints[2]);
    const options = launchOptions(ctx, role);
    assert.equal(options.env.APPDATA, ctx.dir);
    assert.deepEqual(options.args.slice(0, 3), ["--user-data-dir=" + data, "--profile=" + slots[role], "--role=" + role]);
    assert(options.args.includes("--disable-renderer-backgrounding"));
    if (role === "trackingHost") {
      assert(launchOptions({ ...ctx, mode: "--obs" }, role).env.STAGE_TEST_FRAME_TIMES);
      assert(!launchOptions({ ...ctx, mode: "--obs", standard: true }, role).env.STAGE_TEST_FRAME_TIMES);
    }
    for (const mode of ["--minimized", "--obs", "--replay", "--legacy-replay"]) {
      assert(!launchOptions({ ...ctx, mode }, role).args.some(arg => /background-timer|renderer-background/.test(arg)));
    }
  }
  const path = join(data, "slots", slots.autonomousHost, "channel/auto-open.json");
  writeFileSync(path, '{"version":1,"enabled":false}');
  assert.throws(() => checkIsolation(ctx));
  assert.throws(() => launchOptions(ctx, "trackingHost"));
  assert.throws(() => prepare(createRun(), new Map([["slots/tracking-default/input-preferences.json", Buffer.from("{}")]]),
    network(excluded)));
});

test("reject any ordinary slot or foreign evidence directory before IPC and native receiver startup", async () => {
  const ctx = fixture();
  assert.equal(scope(ctx.slots.trackingHost, ctx.dir).restart, false);
  assert.throws(() => scope(ctx.slots.trackingHost, ctx.run));
  assert.throws(() => scope(ctx.slots.trackingHost, ctx.data));
  let touched = false;
  await assert.rejects(openHost({ slot: "tracking-default", dir: ctx.dir }));
  await assert.rejects(openPartner({ session: { slot: "autonomous-default" }, dir: ctx.dir,
    report() {}, settings() { touched = true; } }));
  assert.equal(touched, false);
});

test("launch identity checks parent, archive, package, lock, role and exact slot", () => {
  const app = "isolated", role = "trackingHost", slot = "synthetic";
  const initial = { pid: 456, parent: 123, archive: join(app, "resources/app.asar"), slot, packaged: true };
  const verify = (delta, owner = { pid: 456, role }) => identity({ ...initial, ...delta }, 123, slot, owner, role, app);
  verify({});
  for (const bad of [{ pid: 444 }, { parent: 321 }, { slot: "normal" }, { packaged: false }, { archive: "foreign" }])
    assert.throws(() => verify(bad));
  assert.throws(() => verify({}, { pid: 456, role: "autonomousHost" }));
});

test("stage measurements preserve dimensions and omit screen coordinates", () => {
  assert.deepEqual(stageSize({ x: 100, y: -900, width: 720, height: 900 }), { width: 720, height: 900 });
  assert.throws(() => stageSize({ width: 720, height: 0 }));
});

test("16 saved and two automatic mappings must be live without warnings or stale targets", () => {
  const slot = "test-" + randomUUID();
  const slots = [...Array.from({ length: 16 }, (_, i) => "saved" + i), "body-y", "eye-smile"]
    .map(slotId => ({ slotId, enabled: true, status: "mapped", target: { parameterId: slotId },
      warningMessages: [], invert: false, strength: 1 }));
  const runtimeExport = { packageRevision: 2242, packageId: "fixture" };
  const doc = Buffer.from(JSON.stringify({ exportIdentity: runtimeExport, slots: slots.slice(0, 16) }));
  const initial = new Map([["slots/" + slot + "/model-mapping-profiles/set/test.json", doc]]);
  const mapping = { profileStatus: { kind: "restored", warningMessages: [] }, slots, runtimeExport,
    enabledSlotCount: 18, mappedSlotCount: 18, missingSlotCount: 0 };
  assert.equal(mappingCounts(initial, slot, mapping).saved, 16);
  for (const delta of [{ enabled: false }, { invert: true }, { target: null }, { warningMessages: ["warning"] }]) {
    assert.throws(() => mappingCounts(initial, slot, { ...mapping, slots: slots.with(0, { ...slots[0], ...delta }) }));
  }
});

test("small window must mask secrets, while Channel is automatic and not a fallback listener", () => {
  const web = { browserSourceUrl: null, latestRendererDiagnostics: null, latestClientDiagnostic: null,
    runtimeExport: { summary: null } };
  const channel = { endpointUrl: null, autoOpen: true, temporaryPort: false };
  assert(masked({ web, channel }));
  for (const bad of [{ endpointUrl: "leaked" }, { autoOpen: false }, { temporaryPort: true }, { settingsError: "failed" }])
    assert(!masked({ web, channel: { ...channel, ...bad } }));
  for (const bad of [{ browserSourceUrl: "leaked" }, { latestRendererDiagnostics: {} }, { runtimeExport: { summary: {} } }])
    assert(!masked({ web: { ...web, ...bad }, channel }));
});

test("local preview has to resume after the 2 second grace period, advancing both counters", async () => {
  const paused = { liveFrameMessageCount: 11, renderCount: 10 };
  const run = (resume, render = true, reconnect = false) => {
    let time = 0;
    return previewResume(async () => ({
      web: { connectedClientCount: Number(time < 100 || reconnect && time > 600) },
      metrics: time < resume ? paused : { liveFrameMessageCount: 12, renderCount: render ? 11 : 10 }
    }), paused, () => time, ms => { time += ms; });
  };
  assert.deepEqual(await run(2100), { sinceDisconnectedPollMs: 1950, sinceConnectedPollMs: 2025 });
  await assert.rejects(run(700));
  await assert.rejects(run(2100, false));
  await assert.rejects(run(2100, true, true));
});

test("OBS must see one stable full image with all alpha classes", () => {
  const sample = Buffer.alloc(1080 * 1280 * 4);
  sample[3] = 255;
  sample[7] = 127;
  compareFrames(sample, Buffer.from(sample));
  const changed = Buffer.from(sample);
  changed[0]++;
  assert.throws(() => compareFrames(sample, changed));
  assert.throws(() => compareFrames(sample.subarray(0, 100), sample.subarray(0, 100)));
});

function fake(log, failure) {
  let tick = 0;
  return {
    async player(role, action) {
      log.push("open " + role);
      try { await action(role); }
      finally { log.push("close " + role); }
    },
    async openPartner() {
      return { check: step => log.push("peer " + step), close: () => log.push("peer off"),
        continuity: () => ({ frames: ++tick, renders: failure === "frozen" ? 1 : tick }) };
    },
    async openHost() {
      return { mark: step => log.push(step), check: step => {
        if (step === failure) throw Error("injected");
        log.push(step);
      }, stopObserver: () => log.push("observer off"), close: () => log.push("host off") };
    },
    validate: () => 42, geometry: () => ({}),
    minimize: (role, enabled) => log.push((enabled ? "minimize " : "restore ") + role),
    assertMinimized: role => log.push("still " + role),
    async switchModel(player, kind, mark) { await mark(); log.push("show " + kind); },
    record() {}
  };
}

const end = ["observer off", "close trackingHost", "host off", "peer off", "close autonomousHost"];
test("one receiver covers both transitions, partner survives tracking exit and restart confirms 2D", async () => {
  const log = [];
  await round(fake(log), false, false);
  await round(fake(log), true, false);
  const start = ["open autonomousHost", "open trackingHost"];
  assert.deepEqual(log, [...start, "initial", "peer initial", "switch3d", "show 3d", "three", "peer three",
    "switch2d", "show 2d", "returned", "peer returned", ...end, ...start, "restart", "peer restart", ...end]);
});

test("both controls stay minimized through measurement and restore on interruption or stalled peer", async () => {
  const log = [];
  await round(fake(log), false, true);
  assert.deepEqual(log.slice(2, 9), ["minimize autonomousHost", "minimize trackingHost", "initial",
    "still trackingHost", "still autonomousHost", "restore trackingHost", "restore autonomousHost"]);
  for (const failure of ["three", "frozen"]) {
    const failed = [];
    await assert.rejects(round(fake(failed, failure), false, true));
    assert.deepEqual(failed.slice(-7), ["restore trackingHost", "restore autonomousHost", ...end]);
  }
});

test("replay gets a live partner, dedicated UDP and baseline flag, cleans up on failure", async () => {
  const ctx = fixture();
  const log = [];
  const runReplay = async ({ io, receivePort, excludedPorts, partner, baseline, initial }) => {
    assert.equal(initial, ctx.initial);
    assert(baseline && partner === "autonomousHost" && receivePort === ctx.receivePort);
    assert.deepEqual(excludedPorts, [...excluded, ...ctx.endpoints.map(ep => ep.preferredPort)]);
    assert((await io.partnerSample()).renders > 0);
    throw Error("interrupted");
  };
  await assert.rejects(replayRound(fake(log), runReplay, { ...ctx, baseline: true }), /interrupted/);
  assert.deepEqual(log, ["open autonomousHost", "restore autonomousHost", "peer off", "close autonomousHost"]);
});

test("settings access uses the real separate surface and legacy access stays on control", async () => {
  let opened = false;
  const page = { url: () => "file:///settings/index.html", isClosed: () => !opened, setDefaultTimeout() {},
    pageErrors: () => [], getByTestId: id => ({ waitFor() { assert.equal(id, "settings-nav"); } }),
    getByRole: (_, { name }) => ({ click() { assert.equal(name, "設定を閉じる"); opened = false; } }) };
  const session = { app: { windows: () => [page] }, control: { getByRole: (_, { name }) => ({
    click() { assert.equal(name, "設定"); opened = true; }
  }) } };
  const current = adapter(fixture());
  assert.equal(await current.settings(session), page);
  assert.equal(await current.settings(session), page);
  await current.closeSettings(session);
  assert(!opened);
  const previous = adapter({ ...fixture(), baseline: true });
  assert.equal(await previous.settings(session), session.control);
  await previous.closeSettings(session);
  assert(!opened);
});
