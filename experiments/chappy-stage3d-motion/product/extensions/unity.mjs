import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isolatedBuild } from "../../../../apps/player-3d/tests/isolated-build.mjs";

export async function start(startThreeDRuntime, model, prefix, onFailure) {
  const { executable } = isolatedBuild();
  assert(!Object.keys(process.env).some(key => key.startsWith("STAGE_TEST_")));
  process.env.STAGE_TEST_AUTONOMOUS_LOG = prefix + ".csv";
  try {
    return await startThreeDRuntime({
      executable, args: ["-batchmode", "-force-d3d11", "-logFile", prefix + ".log"],
      configure: {
        manifestPath: model.manifestPath, modelId: model.packageId, sha256: model.sha256,
        frame: { logicalWidth: 1080, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1920 },
        view: { coordinateSpace: "stage-frame-center-v2", zoomScale: 1, pan: { x: 0, y: 0 } },
        revision: 0, senderName: "RiggingLab-Stage-test-" + randomUUID(), previewVisible: false
      },
      onFailure
    });
  } finally {
    delete process.env.STAGE_TEST_AUTONOMOUS_LOG;
  }
}

export function verifyTrace(prefix, added) {
  const { local } = isolatedBuild();
  const assembly = createHash("sha256").update(readFileSync(join(local,
    "build-isolated/Stage3D_Data/Managed/Assembly-CSharp.dll"))).digest("hex");
  const [header, ...lines] = readFileSync(prefix + ".csv", "utf8").trim().split(/\r?\n/);
  const fields = header.split(",");
  const rows = lines.map(line => {
    const values = line.split(",");
    assert.equal(values.length, fields.length);
    return Object.fromEntries(fields.map((field, index) => [field, values[index]]));
  }).filter(row => +row.frameSeq > 0);
  const wave = rows.filter(row => row.clipId === "wave-right");
  assert(wave.length && +wave.at(-1).clipMs > 2400 && wave.every(row => row.playSeq === "1"));
  const total = (sample, key) => +sample.reduce((n, row) => n + Number(row[key]), 0).toFixed(2);
  // Each of the four half-swings must move the arm after the initial raise.
  const arcs = [650, 915, 1180, 1445].map(ms => total(
    wave.filter(row => +row.clipMs >= ms && +row.clipMs < ms + 265), "armStepDeg"));
  assert(arcs.every(sum => sum > 20), JSON.stringify(arcs));
  const idle = rows.slice(0, rows.indexOf(wave[0]));
  const pose = idle.filter(row => row.poseId === "listen-tilt");
  const nod = idle.filter(row => row.gestureId === "soft-nod");
  // The slow first tilt can fall below Quaternion.Angle's per-frame precision.
  // Measure the head as the player returns from speech to the sustained pose.
  const resumed = rows.slice(rows.lastIndexOf(wave.at(-1)) + 1).filter(row => row.poseId === "listen-tilt");
  const tiltDeg = total(resumed, "headStepDeg");
  const nodDeg = total(nod, "headStepDeg");
  if (added) {
    assert(tiltDeg > 5 && nodDeg > 15, JSON.stringify({ tiltDeg, nodDeg }));
    assert(nod.every(row => row.poseId === "listen-tilt"));
    assert.equal(idle.at(-1).poseId, "listen-tilt");
    assert.equal(idle.at(-1).gestureId, "");
  } else assert.equal(pose.length + nod.length + resumed.length, 0);
  return { assembly, rows: rows.length, wave: wave.length, arcs, pose: pose.length, nod: nod.length,
    resumed: resumed.length, tiltDeg, nodDeg };
}
