// Playback only. A's replay child has no camera backend. The Stage uses a private sender registry.
import assert from "node:assert/strict";
import cp from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, realpathSync, existsSync } from "node:fs";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as wait } from "node:timers/promises";
import { assertPrivateExecutable } from "../../player-2d-spout/stage-guards.mjs";

const [trial, buildId, mode] = process.argv.slice(2);
assert.match(trial, /^C:\\workspace\\remie\\private\\hand-tracking\\product\\D\\[a-f0-9]{32}\\[a-f0-9]{32}$/);
assert.match(buildId, /^[a-f0-9]{32}$/);
assert(["smoke", "full", "paired"].includes(mode));
const base = dirname(dirname(dirname(trial)));
const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const camera = join(trial, "native/rtmw-camera.exe");
assert.equal(realpathSync(camera), camera);
assert.equal(hash(camera), hash(join(base, "A/w4/rtmw-replay.exe")));
assert.equal(process.env.RUNTIME_PLAYER_HAND_DIR, dirname(camera));
assert.equal(hash(process.env.RUNTIME_PLAYER_HAND_MODEL), "68db326c5c6f3273456f803eae0faf5440478369f2c3ee67258d2f36512e8d76");
const stage = join(base, "B", buildId, "apps/player-3d/local/build-isolated");
const executable = join(stage, "Stage3D.exe");
const plugin = join(stage, "Stage3D_Data/Plugins/x86_64/StageSpout.dll");
const nativeRoot = join(base, "D/08658787059540cbbc27cbdcddb9dd5d/native/out");
const helper = join(nativeRoot, "isolated/spout2-sender-isolated.exe");
for (const path of [executable, plugin, helper]) assert.equal(realpathSync(path), path);
assert.match(readFileSync(join(stage, "Stage3D_Data/app.info"), "utf8"), /^RiggingLab\r?\nStage3D-isolated(?:\r?\n)?$/);
assertPrivateExecutable(plugin, hash(join(stage, "../native-isolated/StageSpout.dll")));
assertPrivateExecutable(helper, hash(join(nativeRoot, "obj-isolated/spout2-sender-isolated.exe")));
const spawn = cp.spawn;
let device;
cp.spawn = (exe, args, ...rest) => {
  const child = spawn(exe, args, ...rest);
  if (exe === camera && args[0] === "--camera") device = child;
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
const { createHandNative, handNowUs: now } = await source("controllers/tracking/hand-native");
const { HandRun } = await source("controllers/tracking/hand-run");
const { ThreeDTracking } = await source("controllers/tracking/three-d/three-d-tracking");
const { CalibrationStore } = await source("controllers/tracking/three-d/calibration-store");
const { parseObservation } = await source("controllers/tracking/three-d/observation");
hook.deregister();

const native = createHandNative({ packaged: false, resourcesPath: trial });
assert.deepEqual(await native.list(), [{ id: "replay", name: "Replay" }]);
const { period, rows } = JSON.parse(readFileSync(join(dirname(trial), "face.json")));
for (const row of rows) row.raw = Buffer.from(row.raw, "base64").toString("utf8");
const { headDeg, positionM, leftEyeDeg, rightEyeDeg } = rows.map(row => parseObservation(row.raw)).find(p => p?.tracked);
await new CalibrationStore(trial, "load").save({ headDeg, positionM, leftEyeDeg, rightEyeDeg }, () => true, () => {});
const face = new ThreeDTracking({ userDataPath: trial, getMotionMirror: () => true });
await face.setProfile("load");
assert(face.getStatus().valid);
const model = await readStage3dManifest(join(base, "B/e1170b4b5e704def95c72008a350a429/fingers/remie/model.stage3d.json"));
const name = "RiggingLab-Stage-test-" + randomUUID();
const inspect = () => inspectSpout2Sender(helper, name);
const absent = { state: "absent", name };
assert.deepEqual(await inspect(), absent);
const runtime = await startThreeDRuntime({
  executable, args: ["-batchmode", "-force-d3d11", "-logFile", join(trial, "unity.log")],
  configure: {
    manifestPath: model.manifestPath, modelId: model.packageId, sha256: model.sha256,
    frame: { logicalWidth: 1080, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1920 },
    view: { coordinateSpace: "stage-frame-center-v2", zoomScale: 1, pan: { x: 0, y: 0 } },
    revision: 0, senderName: name, previewVisible: false
  }
});
const pid = runtime.pid;
const phases = [], arrivals = [], acknowledgements = [], faceAcks = [], states = [];
const hands = new HandRun(native, state => {
  if (state !== states.at(-1)) states.push(state);
}, () => assert.fail("No preview requested"));

function monitor(worker, stats) {
  const cpu = spawn("pwsh.exe", ["-NoProfile", "-NonInteractive", "-File", join(import.meta.dirname, "watch.ps1"),
    String(process.pid), String(pid), String(worker)], { windowsHide: true });
  const gpu = spawn("nvidia-smi.exe", ["--id=0", "--query-gpu=utilization.gpu,memory.used",
    "--format=csv,noheader,nounits", "--loop-ms=1000"], { windowsHide: true });
  createInterface({ input: cpu.stdout }).on("line", line => stats.cpu.push(JSON.parse(line)));
  createInterface({ input: gpu.stdout }).on("line", line => {
    if (/^\d+,\s*\d+$/.test(line)) stats.gpu.push([now(), ...line.split(",").map(Number)]);
  });
  return () => { cpu.kill(); gpu.kill(); };
}

async function phase(label, loops) {
  const enabled = label === "on";
  let origin = now();
  if (enabled) {
    hands.select({ cameraId: "replay", channel: runtime.hand, mirror: true });
    const deadline = now() + 35e6;
    while (!existsSync(process.env.HAND_REPLAY_ORIGIN)) {
      assert(now() < deadline && !states.includes("error") && !states.includes("retrying"), "Replay startup");
      await wait(10);
    }
    await wait(10);
    origin = Number(readFileSync(process.env.HAND_REPLAY_ORIGIN, "ascii"));
    assert(Number.isSafeInteger(origin) && Math.abs(origin-now()) < 1e6);
  }
  const start = origin + period;
  const end = start + period * loops;
  const stats = { label, start, end, cpu: [], gpu: [], faceCount: 0 };
  phases.push(stats);
  const done = monitor(enabled ? device.pid : 0, stats);
  console.log("Starting", label, loops, "measured loops");
  try {
    let cycle = origin, index = 0;
    while (cycle < end) {
      const due = cycle + rows[index].us;
      const delta = now() - due;
      if (delta < 0) { await wait(Math.max(1, Math.floor(-delta / 1000))); continue; }
      assert(face.observe(rows[index].raw, performance.now() - delta / 1000));
      if (due >= start) stats.faceCount++;
      if (++index === rows.length) { index = 0; cycle += period; }
    }
    await wait(Math.max(0, Math.ceil((end-now()) / 1000)));
    assert.equal(stats.faceCount, loops * rows.length);
    if (enabled) assert.deepEqual(states, ["starting", "running"]);
    await runtime.ping();
    assert.equal((await inspect()).state, "present");
  } finally {
    done();
    if (enabled) await hands.stop();
  }
}

try {
  const detach = face.bind(runtime);
  const inputAck = runtime.input.acknowledge.bind(runtime.input);
  runtime.input.acknowledge = seq => { inputAck(seq); faceAcks.push(now()); };
  const ack = runtime.hand.acknowledge.bind(runtime.hand);
  runtime.hand.acknowledge = (reply, payload) => {
    ack(reply, payload);
    acknowledgements.push([now(), payload.seq]);
  };
  const start = native.start;
  native.start = options => start({ ...options, onObservation(bytes, transit, sample) {
    arrivals.push([now(), sample.seq, sample.captureUs, sample.ageUs]);
    options.onObservation(bytes, transit, sample);
  }});
  await runtime.setOutput(true);
  if (mode === "smoke") await phase("on", 1);
  else {
    await phase("off", 3);
    await phase("on", mode === "paired" ? 3 : 12);
    if (mode === "full") await phase("after", 3);
  }
  detach();
  await runtime.setOutput(false);
} finally {
  await hands.stop();
  await runtime.stop();
  assert.deepEqual(await inspect(), absent);
}
assert(device.exitCode !== null);
writeFileSync(join(trial, "load.json"), JSON.stringify({ mode, pid, phases, arrivals, acknowledgements, faceAcks, states,
  stageSha: hash(executable), replaySha: hash(camera), period }), { flag: "wx" });
