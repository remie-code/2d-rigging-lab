// Hidden smoke test for the isolated Win64 player and its staged native DLL.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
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
const { inspectSpout2Sender } = await source("outputs/spout2/spout2-inspect");
hook.deregister();

const { root, local, executable, helper } = isolatedBuild();
const name = "RiggingLab-Stage-test-" + randomUUID();
const absent = { state: "absent", name };
const inspect = () => inspectSpout2Sender(helper, name);
assert.deepEqual(await inspect(), absent);
const directory = mkdtempSync(join(local, "sender-"));
console.log(directory);
process.env.STAGE_TEST_CAPTURE_DIR = directory;
const prefix = join(directory, "timings");
process.env.STAGE_TEST_FRAME_TIMES = prefix;
const model = await readStage3dManifest(join(root, "experiments/player-stage-phase3/export/local/model/model.stage3d.json"));
const runtime = await startThreeDRuntime({
  executable, args: ["-batchmode", "-force-d3d11", "-logFile", join(directory, "unity.log")],
  configure: {
    manifestPath: model.manifestPath, modelId: model.packageId, sha256: model.sha256,
    frame: { logicalWidth: 1080, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1920 },
    view: { coordinateSpace: "stage-frame-center-v2", zoomScale: 1, pan: { x: 0, y: 0 } },
    revision: 0, senderName: name, previewVisible: false
  }
});
const pid = runtime.pid;
delete process.env.STAGE_TEST_FRAME_TIMES;
delete process.env.STAGE_TEST_CAPTURE_DIR;
try {
  assert.deepEqual(await inspect(), absent);
  await runtime.setOutput(true);
  const present = await inspect();
  console.log(present);
  assert.deepEqual(present, { state: "present", name, width: 1080, height: 1920, dxgiFormat: 28 });
  const png = readFileSync(join(directory, "sender-1.png"));
  assert.equal(png.readUInt32BE(16), 1080);
  assert.equal(png.readUInt32BE(20), 1920);
  await runtime.ping();
  await wait(300);
  await runtime.setOutput(false);
  assert.deepEqual(await inspect(), absent);
} finally {
  await runtime.stop();
  assert.deepEqual(await inspect(), absent);
}

function timings(kind, columns) {
  const [header, ...rows] = readFileSync(prefix + "." + pid + "." + kind + ".csv", "utf8").trim().split(/\r?\n/);
  assert.equal(header, "qpcTicks,qpcFrequency," + columns);
  assert(rows.length >= 2);
  const records = rows.map(line => line.split(",").map(Number));
  for (const [i, row] of records.entries()) {
    assert.equal(row.length, header.split(",").length);
    assert(row.every(Number.isSafeInteger) && row[0] > 0 && row[1] > 0 && row[1] === records[0][1]);
    if (i) assert(row[0] > records[i - 1][0]);
  }
  return records;
}
const rendered = timings("render", "outputActive,pixelWidth,pixelHeight,previewVisible");
const sent = timings("sender", "sequence,dropped");
assert(rendered.every(([, , active, w, h, visible]) => [0, 1].includes(active) && w === 1080 && h === 1920 && !visible));
assert(rendered.some(row => row[2]) && !rendered[0][2]);
assert(sent.every(([, hz, seq, dropped], i) => hz === rendered[0][1] && seq === i + 1 && !dropped));
assert(rendered[0][0] < sent[0][0] && sent.at(-1)[0] <= rendered.at(-1)[0]);
console.log("PASS hidden sender acquisition, release and QPC", { rendered: rendered.length, sent: sent.length });
