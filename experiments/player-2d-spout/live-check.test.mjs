import assert from "node:assert/strict";
import test from "node:test";
import { compareReceived, summarizeSamples } from "./live-check.mjs";
import { width, height } from "./metrics-frames.mjs";

test("ignore motion confined to marked pixels and reject torn observations", () => {
  const a = Buffer.alloc(width * height * 4);
  const b = Buffer.from(a);
  b.fill(1, 0, 32);
  assert.throws(() => compareReceived(a, b));
  b.fill(1, b.length - 32);
  assert.throws(() => compareReceived(a, b), /stayed still/);
  b[32] = 4;
  b[34] = 9;
  b[b.length - 33] = 100;
  assert.equal(compareReceived(a, b).changed, 2);
});

test("calculate source rate and actual Browser draws over their respective timestamps", () => {
  function sample(n) {
    return {
      sequence: 20 + n * 60, producedAtIso: new Date(1000 * n).toISOString(),
      renderer: {
        clientId: 1, renderStatus: "rendering", webgl2Available: "available", runtimeExportLoaded: true,
        receivedAtIso: new Date(800 * n).toISOString(),
        renderMetrics: {
          canvasWidth: 1080, canvasHeight: 1920, liveFrameMessageCount: 48 * n,
          scheduledRenderCount: 32 * n, coalescedLiveFrameCount: 16 * n,
          liveRenderInputEvaluationDurationSampleCount: 32 * n
        }
      }
    };
  }
  const rows = [sample(1), sample(2), sample(3)];
  const { source, browser } = summarizeSamples(rows);
  assert.equal(source.fps, 60);
  assert.equal(browser.fps, 40);
  assert.equal(browser.draws, 64);
  assert.equal(browser.messages, 96);
  assert.equal(browser.coalesced, 32);
  assert.equal(browser.evaluations, 64);
  rows[1].renderer.clientId = 2;
  assert.throws(() => summarizeSamples(rows));
  assert.deepEqual(summarizeSamples(rows.map(row => ({ ...row, renderer: null }))), { source });
});
