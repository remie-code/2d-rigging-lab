// Private Spout registry + simulated camera. No UDP adapter or real camera.
import assert from "node:assert/strict";
import cp from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import { join, resolve, sep } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { assertPrivateExecutable } from "../../player-2d-spout/stage-guards.mjs";

const base = "C:\\workspace\\remie\\private\\hand-tracking\\product";
const [run, expected, stage] = process.argv.slice(2);
assert.match(run, /^[a-f0-9]{32}$/);
const folder = join(base, "D", run);
const camera = join(folder, "rtmw-camera.exe");
const hash = file => createHash("sha256").update(readFileSync(file)).digest("hex");
assert.equal(realpathSync(camera), camera);
assert.equal(hash(camera), expected.toLowerCase());
process.env.RUNTIME_PLAYER_HAND_DIR = folder;
process.env.RUNTIME_PLAYER_HAND_MODEL = join(folder, "dummy.onnx");
const spawn = cp.spawn;
const devices = [];
cp.spawn = (exe, args, ...rest) => {
  const child = spawn(exe, args, ...rest);
  if (exe === camera && args[0] === "--camera") devices.push(child);
  return child;
};
syncBuiltinESMExports();
const player = new URL("../../../apps/runtime-player/src/", import.meta.url);
const hook = registerHooks({
  resolve(id, context, next) {
    return next(context.parentURL?.startsWith(player.href) && id.startsWith(".") ? id + ".ts" : id, context);
  }
});
const source = id => import(new URL("main/" + id + ".ts", player));
const { startThreeDRuntime } = await source("stage/three-d/three-d-runtime");
const { readStage3dManifest } = await source("models/three-d/stage3d-manifest");
const { inspectSpout2Sender } = await source("outputs/spout2/spout2-inspect");
const { createHandNative, handNowUs } = await source("controllers/tracking/hand-native");
const { HandRun } = await source("controllers/tracking/hand-run");
hook.deregister();

const native = createHandNative({ packaged: false, resourcesPath: folder });
const id = "synthetic-camera";
assert.deepEqual(await native.list(), [{ id, name: "Test camera" }]);
const helper = join(folder, "native/out/isolated/spout2-sender-isolated.exe");
assertPrivateExecutable(helper, hash(join(folder, "native/out/obj-isolated/spout2-sender-isolated.exe")));
const name = "RiggingLab-Stage-test-" + randomUUID();
const inspect = () => inspectSpout2Sender(helper, name);
const absent = { state: "absent", name };
const present = { state: "present", name, width: 1080, height: 1920, dxgiFormat: 28 };
assert.deepEqual(await inspect(), absent);
const phases = [];
async function until(condition) {
  const end = performance.now() + 8000;
  while (!condition()) {
    assert(performance.now() < end, "Timeout: " + phases.join(","));
    await wait(30);
  }
}

async function exercise(channel, probe) {
  let active = 0;
  const calls = [];
  const run = new HandRun(native, state => {
    if (phases.at(-1) !== state) phases.push(state);
    if (state === "running") active++;
  }, () => assert.fail("Unexpected preview"));
  const target = { cameraId: id, channel, mirror: false };
  const occupied = native.start({
    id, generation: 1,
    onObservation: (_, __, sample) => calls.push(sample.seq),
    onPreview: () => assert.fail("Unexpected preview")
  });
  try {
    await until(() => calls.length >= 2);
    run.select(target);
    await until(() => phases.at(-1) === "retrying");
    await probe("busy");
    await occupied.stop();
    await until(() => active >= 5);
    // Inspection can outlast the first retry delay. Every losing process
    // must have reported contention before a new owner takes over.
    const contenders = devices.slice(1, -1);
    assert(contenders.length >= 1 && contenders.every(child => child.exitCode === 4));
    await probe("first");
    assert(devices.at(-1).kill()); // Only the mock child captured by this process.
    await until(() => phases.at(-1) === "error");
    await probe("fault");
    const before = active;
    run.select(target);
    await until(() => active >= before + 5);
    await probe("restarted");
    await run.stop();
    await probe("stopped");
    assert.deepEqual(phases, [...contenders.flatMap(() => ["starting", "retrying"]),
      "starting", "running", "error", "starting", "running"]);
    assert(devices.every(child => child.exitCode !== null || child.signalCode !== null));
  } finally {
    await occupied.stop();
    await run.stop();
  }
}

if (!stage) {
  const events = [];
  await exercise({
    begin(generation) { events.push(["start", generation]); return true; },
    submit() { return true; },
    stop(generation) { events.push(["stop", generation]); return true; }
  }, async () => {});
  assert.equal(events.length, 2 * (devices.length - 1));
  for (let i = 0; i < events.length; i += 2) assert.equal(events[i][1], events[i + 1][1]);
  console.log("PASS mock contention, retry, child failure, restart, EOF and release");
} else {
  const build = resolve(stage);
  assert(build.startsWith(join(base, "B") + sep));
  const executable = join(build, "Stage3D.exe");
  const plugin = join(build, "Stage3D_Data/Plugins/x86_64/StageSpout.dll");
  for (const file of [executable, plugin]) assert.equal(realpathSync(file), file);
  assert.match(readFileSync(join(build, "Stage3D_Data/app.info"), "utf8"), /^RiggingLab\r?\nStage3D-isolated(?:\r?\n)?$/);
  assertPrivateExecutable(plugin, hash(join(build, "../native-isolated/StageSpout.dll")));
  const model = await readStage3dManifest(join(base, "B/e1170b4b5e704def95c72008a350a429/fingers/remie/model.stage3d.json"));
  const directory = mkdtempSync(join(folder, "hidden-"));
  const prefix = join(directory, "timings");
  assert.equal(process.env.STAGE_TEST_CAPTURE_DIR, undefined);
  process.env.STAGE_TEST_FRAME_TIMES = prefix;
  const runtime = await startThreeDRuntime({
    executable, args: ["-batchmode", "-force-d3d11", "-logFile", join(directory, "unity.log")],
    configure: {
      manifestPath: model.manifestPath, modelId: model.packageId, sha256: model.sha256,
      frame: { logicalWidth: 1080, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1920 },
      view: { coordinateSpace: "stage-frame-center-v2", zoomScale: 1, pan: { x: 0, y: 0 } },
      revision: 0, senderName: name, previewVisible: false
    }
  });
  delete process.env.STAGE_TEST_FRAME_TIMES;
  const pid = runtime.pid;
  const spans = [];
  try {
    const channel = runtime.hand;
    assert(channel, "Expected hand support");
    const acks = new Map();
    const acknowledge = channel.acknowledge.bind(channel);
    channel.acknowledge = (reply, ack) => {
      acknowledge(reply, ack);
      const set = acks.get(ack.generation) ?? new Set();
      set.add(ack.seq);
      acks.set(ack.generation, set);
    };
    await runtime.setOutput(true);
    await exercise(channel, async phase => {
      await runtime.ping();
      assert.deepEqual(await inspect(), present);
      const start = handNowUs();
      await wait(300);
      spans.push([start, handNowUs()]);
      if (phase === "first" || phase === "restarted") {
        assert.equal(acks.size, phase === "first" ? 1 : 2);
        assert([...acks.values()].every(set => set.size >= 3));
      }
    });
    await runtime.setOutput(false);
    assert.deepEqual(await inspect(), absent);
  } finally {
    await runtime.stop();
    assert.deepEqual(await inspect(), absent);
  }
  const rows = kind => readFileSync(prefix + "." + pid + "." + kind + ".csv", "utf8")
    .trim().split(/\r?\n/).slice(1).map(line => line.split(",").map(Number));
  const renders = rows("render"), sends = rows("sender");
  assert(renders.every(([, , , w, h, visible]) => w === 1080 && h === 1920 && !visible));
  for (const [start, end] of spans) {
    const inside = ([ticks, hz]) => ticks * 1e6 / hz >= start && ticks * 1e6 / hz < end;
    assert(renders.filter(inside).filter(row => row[2]).length >= 2);
    assert(sends.filter(inside).filter(row => !row[3]).length >= 2);
  }
  console.log("PASS hidden Stage hand ACKs without face, isolated Spout throughout all five phases, release");
}
