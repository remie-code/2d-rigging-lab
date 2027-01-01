// node --experimental-transform-types experiments/chappy-stage3d-motion/verification/soak.mjs --live
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isolatedBuild } from "../../../apps/player-3d/tests/isolated-build.mjs";

const mode = process.argv[2];
assert(process.argv.length === 3 && ["--smoke", "--live"].includes(mode));
assert(!Object.keys(process.env).some(k => k.startsWith("STAGE_TEST_")));
const { root, local, executable, helper } = isolatedBuild();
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
const { loadStage3dMotionAssets } = await source("controllers/autonomous/control-channel/stage3d-motion-assets");
hook.deregister();

const { approval } = await loadStage3dMotionAssets(join(root, "apps/runtime-player/assets"), console.warn);
const observation = JSON.parse(readFileSync(join(root, "discussion/runtime-player/architecture/hand-observation-v1.json")));
const dir = mkdtempSync(join(local, "soak-"));
console.log(dir);
const duration = mode === "--live" ? 600000 : 8000;
const assembly = createHash("sha256").update(readFileSync(join(local,
  "build-isolated/Stage3D_Data/Managed/Assembly-CSharp.dll"))).digest("hex");
const report = { duration, assembly, processes: [], memory: [], timeouts: [], gestures: 0 };
const save = () => writeFileSync(join(dir, "run.json"), JSON.stringify(report, null, 2));
const runs = [];
const now = () => Math.round(performance.now());
const start = now();
let failure;
async function launch(role, file) {
  const model = await readStage3dManifest(join(root, file, "model.stage3d.json"));
  const senderName = "RiggingLab-Stage-test-" + randomUUID();
  const inspect = () => inspectSpout2Sender(helper, senderName);
  assert.equal((await inspect()).state, "absent");
  const prefix = join(dir, role);
  process.env.STAGE_TEST_FRAME_TIMES = prefix;
  if (role === "host") process.env.STAGE_TEST_AUTONOMOUS_LOG = prefix + ".csv";
  else process.env.STAGE_TEST_INPUT_TRACE = "1";
  try {
    const runtime = await startThreeDRuntime({
      executable, args: ["-batchmode", "-force-d3d11", "-logFile", prefix + ".log"],
      configure: {
        manifestPath: model.manifestPath, modelId: model.packageId, sha256: model.sha256,
        frame: { logicalWidth: 1080, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1920 },
        view: { coordinateSpace: "stage-frame-center-v2", zoomScale: 1, pan: { x: 0, y: 0 } },
        revision: 0, senderName, previewVisible: false
      },
      onFailure: error => { failure = error; },
      onInputTimeout: () => report.timeouts.push({ role, ms: now() - start })
    });
    const info = { role, pid: runtime.pid, model: model.packageId, sha256: model.sha256, senderName };
    runs.push({ runtime, inspect, info });
    report.processes.push(info);
    return runtime;
  } finally {
    delete process.env.STAGE_TEST_FRAME_TIMES;
    delete process.env.STAGE_TEST_INPUT_TRACE;
    delete process.env.STAGE_TEST_AUTONOMOUS_LOG;
  }
}
async function memory() {
  const ids = runs.map(({ info }) => info.pid);
  assert(ids.every(Number.isSafeInteger));
  const { stdout } = await promisify(execFile)("pwsh.exe", ["-NoProfile", "-NonInteractive", "-Command",
    "Get-Process -Id " + ids.join(",") + " -ErrorAction Stop | Select-Object Id,WorkingSet64,PrivateMemorySize64 | ConvertTo-Json -Compress"
  ], { windowsHide: true, timeout: 8000 });
  const rows = JSON.parse(stdout);
  assert(ids.every(id => rows.some(row => row.Id === id)));
  report.memory.push({ ms: now() - start, rows });
  save();
}
const weights = [
  "jawOpen", "mouthFunnel", "mouthPucker", "mouthClose", "eyeBlink_L", "eyeBlink_R",
  "mouthSmile_L", "mouthSmile_R", "mouthStretch_L", "mouthStretch_R", "mouthLowerDown_L",
  "mouthLowerDown_R", "mouthUpperUp_L", "mouthUpperUp_R"
];
const zero = { x: 0, y: 0, z: 0 };
const pose = { headDeg: zero, positionM: zero, leftEyeDeg: zero, rightEyeDeg: zero };
try {
  const tracking = await launch("tracking", "apps/runtime-player/local/Phase3/models/remie-3d");
  const host = await launch("host", "apps/player-3d/local/chappy-w1-bind/models/runtime");
  const channel = host.autonomous;
  const caps = await channel.activate(approval, () => report.gestures++);
  assert(!caps.profileIssue && ["cinema-chin", "chin-dip"].every(id => caps.neutralIds.includes(id)));
  assert(tracking.hand.begin(1, false, () => report.timeouts.push({ role: "hand", ms: now() - start })));
  // Count ACKs without retaining raw hand data. ACK includes late samples.
  const receive = tracking.receive.bind(tracking);
  const ack = report.hand = { count: 0, maxGapMs: 0 };
  tracking.receive = message => {
    receive(message);
    if (message.type !== "handAck") return;
    const ms = now() - start;
    ack.count++;
    if (ack.lastMs != null) ack.maxGapMs = Math.max(ack.maxGapMs, ms - ack.lastMs);
    ack.lastMs = ms;
    ack.seq = message.ack.seq;
  };
  for (const { runtime, info, inspect } of runs) {
    await runtime.setOutput(true);
    assert.deepEqual(await inspect(), { state: "present", name: info.senderName, width: 1080, height: 1920, dxgiFormat: 28 });
  }
  const began = now();
  report.startupMs = began - start;
  console.log("both outputs ready", report.startupMs);
  let seq = 0, last = began, nextMemory = 0, pending;
  report.maxSubmitGapMs = 0;
  while (true) {
    if (failure) throw failure;
    const current = now(), elapsed = current - began;
    report.maxSubmitGapMs = Math.max(report.maxSubmitGapMs, current - last);
    last = current;
    const wave = Math.sin(elapsed / 300);
    const open = .5 + .45 * wave;
    tracking.sendInput({ ...pose, sampleSeq: ++seq, observedMs: performance.now(), tracked: true,
      headDeg: { x: 0, y: 22 * wave, z: 0 }, weights: weights.map(name => ({ name, value: name === "jawOpen" ? open : 0 })),
      calibration: { ...pose, valid: true, revision: 1 } });
    observation.seq = seq;
    observation.captureUs = Number(process.hrtime.bigint() / 1000n) - observation.ageUs;
    observation.left.lastDetectedUs = observation.captureUs;
    observation.right.lastDetectedUs = observation.captureUs - 33333;
    assert(tracking.hand.submit(Buffer.from(JSON.stringify(observation)), 0));
    const selectionSeq = Math.floor(elapsed / 5000) + 1;
    assert(channel.sendFrame({ frameSeq: seq, neutral: { owner: 1, generation: 1, selectionSeq,
      poseId: "cinema-chin", gestureId: selectionSeq % 2 === 0 ? "chin-dip" : null },
      gaze: { x: .5 + wave * .4, y: .1, strength: .8, epoch: 1 },
      mouth: { a: open, i: 0, u: 0, e: 0, o: 0, open } }));
    if (elapsed >= duration) break;
    if (elapsed >= nextMemory) {
      pending = memory().catch(error => { failure = error; });
      nextMemory += 30000;
    }
    await wait(32);
  }
  report.sent = seq;
  report.steadyMs = last - began;
  await pending;
  await Promise.all(runs.map(run => run.runtime.ping()));
  await wait(50);
  report.drainMs = now() - last;
  assert(ack.seq >= seq - 2 && !report.timeouts.length);
  assert(tracking.hand.stop(1));
  if (failure) throw failure;
} finally {
  const stop = now();
  const closed = await Promise.allSettled(runs.map(async ({ runtime, info, inspect }) => {
    try { await runtime.setOutput(false); }
    finally { await runtime.stop(); }
    info.exited = runtime.exitConfirmed;
    info.after = (await inspect()).state;
    assert(info.exited && info.after === "absent");
  }));
  report.stopMs = now() - stop;
  save();
  for (const result of closed) if (result.status === "rejected") throw result.reason;
}
if (failure) throw failure;
console.log("stopped", report.sent, report.hand, report.timeouts);
