import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { sha256 } from "../runtime-core-performance/bench/measure.mjs";
import { height, width } from "./metrics-frames.mjs";

const manifest = join(import.meta.dirname, "../player-stage-phase2/control/local/wave3-a-final-build.json");

export function checkFinalBuild(dir) {
  const expected = JSON.parse(readFileSync(manifest));
  assert.equal(expected.algorithm, "SHA-256");
  assert.equal(Object.keys(expected.hashes).length, 14);
  const out = join(dir, "out");
  const hashes = {};
  for (const entry of readdirSync(out, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    assert(entry.isFile());
    const path = join(entry.parentPath, entry.name);
    hashes[path.slice(dir.length + 1).replaceAll("\\", "/")] = sha256(readFileSync(path));
  }
  assert.deepEqual(hashes, expected.hashes, "Wave 3 final build differs");
  return { main: hashes["out/main/main.js"], count: Object.keys(hashes).length, manifest: sha256(readFileSync(manifest)) };
}

export function compareReceived(a, b) {
  assert.equal(a.length, width * height * 4);
  assert.equal(b.length, a.length);
  const markers = [a, b].map(frame => {
    assert.deepEqual(frame.subarray(0, 32), frame.subarray(-32));
    return frame.subarray(0, 32).toString("hex");
  });
  assert.notEqual(markers[0], markers[1]);
  let changed = 0;
  for (let offset = 32; offset < a.length - 32; offset += 4) {
    if (a.readUInt32LE(offset) !== b.readUInt32LE(offset)) ++changed;
  }
  assert(changed > 0, "Received model stayed still outside the two markers");
  return { markers, changed };
}

export function summarizeSamples(samples) {
  const first = samples[0], last = samples.at(-1);
  const inputFrames = last.sequence - first.sequence;
  const elapsedMs = Date.parse(last.producedAtIso) - Date.parse(first.producedAtIso);
  assert(inputFrames > 0 && elapsedMs > 0);
  const source = { inputFrames, elapsedMs, fps: inputFrames * 1000 / elapsedMs };
  if (!first.renderer) return { source };
  const renderer = first.renderer;
  const elapsed = Date.parse(last.renderer.receivedAtIso) - Date.parse(renderer.receivedAtIso);
  const delta = key => last.renderer.renderMetrics[key] - renderer.renderMetrics[key];
  const draws = delta("scheduledRenderCount");
  assert(draws > 0 && elapsed > 0);
  for (const row of samples) {
    assert.equal(row.renderer.clientId, renderer.clientId);
    assert.equal(row.renderer.webgl2Available, "available");
    assert.equal(row.renderer.renderStatus, "rendering");
    assert.equal(row.renderer.runtimeExportLoaded, true);
  }
  const { canvasWidth, canvasHeight } = renderer.renderMetrics;
  return {
    source,
    browser: {
      clientId: renderer.clientId, canvasWidth, canvasHeight, diagnosticsElapsedMs: elapsed,
      messages: delta("liveFrameMessageCount"), coalesced: delta("coalescedLiveFrameCount"),
      draws, evaluations: delta("liveRenderInputEvaluationDurationSampleCount"),
      fps: draws * 1000 / elapsed
    }
  };
}
