// Synthetic files and UI actions only. No launches, probes or UDP binding.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { json, regular, restored } from "../../player-stage-phase4/verify/runtime/guard.mjs";
import { createRun, network, prepare } from "../runtime/guard.mjs";
import { checkAuto, expected, migratedSelection, prepareAuto, request, verifyAfter } from "./auto-guard.mjs";
import { scenario, unused, validateStatus } from "./auto-input.mjs";

const excluded = [17308, 17309, 17310, 49983, 13127, 13128];
const initialSelection = { schemaVersion: "runtime-player-stage-selection-v1", selectedModelId: "two", framing: {} };
const model = { characterId: "one", kind: "2d", modelId: "two" };
const window = {
  updatedAtIso: new Date(0).toISOString(), windows: { control: { bounds: {} }, stage: { bounds: {} } },
  stageView: { transform: { zoomScale: 1 } }, stageMotion: { settings: { enabled: true } }, stageEnvironment: {}
};
const parser = { parseRuntimePlayerWindowStateDocument: document => ({ ok: true, warningMessages: [], document }) };

function fixture() {
  const entries = new Map();
  for (const label of ["tracking-default", "autonomous-default"]) {
    const prefix = "slots/" + label + "/";
    entries.set(prefix + "stage-selection/runtime-player.json", Buffer.from(JSON.stringify(initialSelection)));
    entries.set(prefix + "window-state/runtime-player.json", Buffer.from(JSON.stringify(window)));
  }
  const base = prepare(createRun(), entries, network(excluded));
  const ctx = prepareAuto({ ...base, appDir: "synthetic", plan: { trackingHost: { model, framing: {} } } });
  const changes = [...base.initial].filter(([name, bytes]) => !bytes.equals(ctx.initial.get(name)));
  assert.deepEqual(changes.map(([name]) => name), ["slots/" + ctx.slots.trackingHost + "/input-preferences.json"]);
  restored(ctx, true, parser);
  return ctx;
}

test("fixed inspection and source only, with all six known endpoints excluded", () => {
  const args = ["--auto-receive", "--exclude=" + excluded.join(",")];
  const options = request(args);
  assert(!options.baseline && !options.replay);
  assert.equal(options.inspection, "cef6d2a9-4751-451c-9afe-7b902480b40f");
  for (const bad of [[], ["--legacy-replay", args[1]], [...args, "../other"], [args[0], "--exclude=49983"]]) {
    assert.throws(() => request(bad));
  }
});

test("the sole enabled preference and both launches belong to one fresh isolated run", () => {
  const ctx = fixture();
  for (const [index, trial] of ctx.trials.entries()) {
    checkAuto(ctx, trial, !!index);
    assert.throws(() => checkAuto(ctx, trial, !index));
    const changed = structuredClone(trial);
    changed.options.args[1] = "--profile=tracking-default";
    assert.throws(() => checkAuto(ctx, changed, !!index));
  }
  const host = join(ctx.data, "slots", ctx.slots.trackingHost, "input-preferences.json");
  assert.deepEqual(json(host), { version: 1, ...expected(ctx.receivePort) });
  for (const patch of [{ autoReceive: false }, { receivePort: 49983 }, { iphoneHost: "device" }]) {
    writeFileSync(regular(host), JSON.stringify({ version: 1, ...expected(ctx.receivePort), ...patch }));
    assert.throws(() => checkAuto(ctx, ctx.trials[0], false));
  }
  assert.throws(() => prepareAuto(ctx));
});

test("only the host 2D history and window placement may change, never the partner", () => {
  const ctx = fixture();
  const home = join(ctx.data, "slots", ctx.slots.trackingHost);
  const history = join(home, "stage-selection/runtime-player.json");
  const migrated = migratedSelection(initialSelection, model);
  writeFileSync(regular(history), JSON.stringify(migrated));
  assert.equal(verifyAfter(ctx, parser).checked, ctx.initial.size);
  writeFileSync(history, JSON.stringify({ ...migrated, recent: [] }));
  assert.throws(() => verifyAfter(ctx, parser));
  writeFileSync(history, JSON.stringify(migrated));
  const bounds = join(home, "window-state/runtime-player.json");
  writeFileSync(regular(bounds), JSON.stringify({ ...window, stageMotion: {} }));
  assert.throws(() => verifyAfter(ctx, parser));
  writeFileSync(bounds, JSON.stringify(window));
  const other = join(ctx.data, "slots", ctx.slots.autonomousHost);
  writeFileSync(regular(join(other, "window-state/runtime-player.json")), JSON.stringify({ ...window, updatedAtIso: new Date(1).toISOString() }));
  assert.throws(() => checkAuto(ctx, ctx.trials[1], true));
  writeFileSync(join(other, "window-state/runtime-player.json"), JSON.stringify(window));
  mkdirSync(join(other, "unapproved"));
  writeFileSync(join(other, "unapproved", "cache"), "", { flag: "wx" });
  assert.throws(() => verifyAfter(ctx, parser));
});

test("the only accepted state is an empty receiver with no iPhone request on its own port", () => {
  const port = 53600;
  const input = { receivePort: port, source: "ifacialmocap", transport: "udp", connectionState: "listening", packetCount: 0,
    diagnostics: { handshake: { result: "not-attempted", attempted: false } } };
  const prefs = { preferences: expected(port), saveState: "saved" };
  validateStatus({ input, prefs }, "listening", port);
  validateStatus({ input: { ...input, connectionState: "error", errorMessage: "bind EADDRINUSE" }, prefs }, "error", port);
  for (const patch of [{ receivePort: 49983 }, { packetCount: 1 }, { remote: {} }, { diagnostics: {} },
    { connectionState: "idle" }, { iphoneHost: "device" }, { errorMessage: "unknown" }]) {
    assert.throws(() => validateStatus({ input: { ...input, ...patch }, prefs }, "listening", port));
  }
  assert.throws(() => validateStatus({ input, prefs: { ...prefs, saveState: "read-error" } }, "listening", port));
  assert(unused("UDP  0.0.0.0:53601 *:*  7", port));
  assert(!unused("UDP  127.0.0.1:53600 *:*  7", port));
});

test("manual stop persists across two settings windows and retry waits for conflict release", async () => {
  const calls = [];
  const steps = Object.fromEntries(["listening", "stop", "checkIdle", "watch", "openSettings", "closeSettings",
    "noRestart", "start", "error", "retry"].map(key => [key, () => calls.push(key)]));
  steps.conflict = async action => { calls.push("occupied"); await action(); calls.push("released"); };
  assert.equal((await scenario(steps, false)).settingsCycles, 2);
  assert.deepEqual(calls.splice(0), ["listening", "stop", "checkIdle", "watch",
    "openSettings", "checkIdle", "closeSettings", "checkIdle", "openSettings", "checkIdle", "closeSettings", "checkIdle",
    "noRestart", "occupied", "start", "error", "released", "retry", "listening"]);
  assert((await scenario(steps, true)).restartedListening);
  assert.deepEqual(calls, ["listening"]);
});
