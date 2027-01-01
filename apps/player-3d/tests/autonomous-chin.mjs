// node --experimental-transform-types apps/player-3d/tests/autonomous-chin.mjs [--check]
// --check reads the model and motions without starting Unity. The live run needs exclusive GPU access.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { isolatedBuild } from "./isolated-build.mjs";

const player = new URL("../../runtime-player/src/", import.meta.url);
const hook = registerHooks({
  resolve(id, context, next) {
    return next(context.parentURL?.startsWith(player.href) && id.startsWith(".") ? id + ".ts" : id, context);
  }
});
const source = id => import(new URL("main/" + id + ".ts", player));
const { startThreeDRuntime } = await source("stage/three-d/three-d-runtime");
const { readStage3dManifest } = await source("models/three-d/stage3d-manifest");
const { loadStage3dMotionAssets } = await source("controllers/autonomous/control-channel/stage3d-motion-assets");
hook.deregister();

assert(process.argv.length === 2 || (process.argv.length === 3 && process.argv[2] === "--check"));
const model = await readStage3dManifest(join(import.meta.dirname, "../local/chappy-w1-bind/models/runtime/model.stage3d.json"));
const { approval } = await loadStage3dMotionAssets(join(import.meta.dirname, "../../runtime-player/assets"), console.warn);
const poseId = "cinema-chin";
const gestures = ["chin-dip", "follow-line"];
for (const id of [poseId, ...gestures]) assert(approval.neutral.some(ref => ref.id === id), id);
const pose = JSON.parse(readFileSync(join(approval.root, "neutral", poseId + ".json"), "utf8"));
assert.equal(pose.tracks.find(track => track.target === "contact.chinRight").keys.at(-1).value[0], .8);
const counts = { approvedSpeech: approval.speech.length, approvedNeutral: approval.neutral.length };
console.log({ ...counts, durationMs: pose.durationMs });
if (process.argv[2] === "--check") process.exit(0);

const { local, executable } = isolatedBuild();
assert(!Object.keys(process.env).some(key => key.startsWith("STAGE_TEST_")));
const directory = mkdtempSync(join(local, "chin-"));
const trace = join(directory, "trace.csv");
console.log(directory);
let failure;
process.env.STAGE_TEST_AUTONOMOUS_LOG = trace;
const runtime = await startThreeDRuntime({
  executable, args: ["-batchmode", "-force-d3d11", "-logFile", join(directory, "unity.log")],
  configure: {
    manifestPath: model.manifestPath, modelId: model.packageId, sha256: model.sha256,
    frame: { logicalWidth: 1080, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1920 },
    view: { coordinateSpace: "stage-frame-center-v2", zoomScale: 1, pan: { x: 0, y: 0 } },
    revision: 0, senderName: "RiggingLab-Stage-test-" + randomUUID(), previewVisible: false
  },
  onFailure: error => { failure = error; }
}).finally(() => { delete process.env.STAGE_TEST_AUTONOMOUS_LOG; });

const channel = runtime.autonomous;
const notices = [];
const context = { owner: 1, generation: 1 };
let frameSeq = 0;
async function hold(selectionSeq, gestureId, durationMs) {
  const until = performance.now() + durationMs;
  while (performance.now() < until) {
    if (failure) throw failure;
    assert(channel.sendFrame({
      frameSeq: ++frameSeq, neutral: { ...context, selectionSeq, poseId, gestureId }, gaze: null,
      mouth: { a: 0, i: 0, u: 0, e: 0, o: 0, open: 0 }
    }));
    await wait(Math.min(16, until - performance.now()));
  }
}

const summary = { ...counts, pid: runtime.pid, notices };
try {
  assert(channel, "Expected autonomous support");
  const start = performance.now();
  const caps = await channel.activate(approval, event => notices.push(event));
  summary.activateMs = Math.round(performance.now() - start);
  summary.speech = caps.speechIds.length;
  summary.neutral = caps.neutralIds.length;
  console.log(summary);
  assert.equal(caps.profileIssue, undefined);
  assert(caps.chinRight && caps.fingers && caps.legs);
  for (const id of [poseId, ...gestures]) assert(caps.neutralIds.includes(id), id);
  await hold(1, null, pose.durationMs + 300);
  await hold(2, gestures[0], 800);
  await hold(3, gestures[1], 2200);
  await runtime.ping();
} finally {
  await runtime.stop();
}
summary.exitConfirmed = runtime.exitConfirmed;
if (failure) throw failure;
assert(summary.exitConfirmed);
const bytes = readFileSync(trace);
assert(bytes.length < 16 * 1024 * 1024);
const [header, ...lines] = bytes.toString("utf8").trim().split(/\r?\n/);
const fields = header.split(",");
const rows = lines.map(line => {
  const values = line.split(",");
  assert.equal(values.length, fields.length);
  return Object.fromEntries(fields.map((field, index) => [field, values[index]]));
});
const start = rows.find(row => row.poseId === poseId);
const dip = rows.findIndex(row => row.gestureId === gestures[0]);
const follow = rows.findIndex(row => row.gestureId === gestures[1]);
assert(start && dip > 0 && follow > dip);
const held = rows.slice(dip - 1);
const contact = held.map(row => Number(row.contact));
const steps = held.map(row => Number(row.armStepDeg));
Object.assign(summary, {
  bytes: bytes.length, rows: rows.length, heldRows: held.length, sent: frameSeq,
  poseMs: rows[dip].nowMs - start.nowMs, dipMs: rows[follow].nowMs - rows[dip].nowMs,
  followMs: rows.at(-1).nowMs - rows[follow].nowMs,
  contactMin: Math.min(...contact), contactMax: Math.max(...contact),
  switchArmStepDeg: Number(rows[follow].armStepDeg), maxArmStepDeg: Math.max(...steps)
});
console.log(summary);
writeFileSync(join(directory, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
assert.deepEqual(notices, gestures.map((gestureId, index) => ({ ...context, gestureId, selectionSeq: index + 2 })));
assert(summary.poseMs >= pose.durationMs && Math.abs(summary.dipMs - 800) < 100 && summary.followMs >= 2000);
assert(held.every(row => row.poseId === poseId && Number(row.frameSeq) > 0));
assert(rows.slice(dip, follow).every(row => row.gestureId === gestures[0]));
assert(rows.slice(follow).every(row => row.gestureId === gestures[1]));
assert(contact.every(value => Math.abs(value - .8) < .00001));
assert(steps.every(value => Number.isFinite(value) && value >= 0) && summary.maxArmStepDeg > 0);
assert.equal(summary.speech, counts.approvedSpeech);
assert.equal(summary.neutral, counts.approvedNeutral);
