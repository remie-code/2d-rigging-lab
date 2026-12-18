import assert from "node:assert/strict";
import test from "node:test";
import { sample } from "../w4/check.mjs";
import { inspectMonitor } from "../w4/check-monitor.mjs";
import { renderSummary } from "./recheck.mjs";
import { verifySwitch } from "./recheck-switch.mjs";

test("coalesced Stage notifications report uncovered deltas and exclude post-snapshot data", () => {
  const start = { source: "stage", label: "start", renderCount: 10, rafDeltaSampleCount: 7, beginMs: 1, endMs: 3 };
  const end = { source: "stage", label: "end", renderCount: 16, rafDeltaSampleCount: 12, beginMs: 1000, endMs: 1004, samples: 3 };
  const rows = [[11, 8, 30], [16, 12, 40], [17, 13, 120]];
  const result = renderSummary(start, end, rows);
  assert.equal(result.fps, 6);
  assert.deepEqual(result.raf, { total: 5, observed: 2, missing: 3, afterSnapshot: 1, p95Ms: 40, p99Ms: 40, maxMs: 40 });
  assert.throws(() => renderSummary(start, end, rows.slice(1)));
  assert.throws(() => renderSummary(start, end, [rows[0], rows[0], rows[2]]));
});

test("Browser rate uses diagnostic receipt timestamps and rejects a counter reset", () => {
  const start = { source: "browser", label: "start", beginMs: 1, endMs: 10,
    receivedAtIso: "2026-01-01T00:00:00Z", renderCount: 10 };
  const end = { source: "browser", label: "end", beginMs: 900, endMs: 901,
    receivedAtIso: "2026-01-01T00:00:01Z", renderCount: 40 };
  assert.equal(renderSummary(start, end).fps, 30);
  assert.throws(() => renderSummary(start, { ...end, renderCount: 1 }));
  assert.throws(() => renderSummary(start, { ...end, receivedAtIso: start.receivedAtIso }));
});

function recording(side, captures) {
  const name = "RiggingLab-Stage-test-00000000-0000-4000-8000-00000000000" + Number(side);
  const dimensions = { width: 1080, height: side ? 1920 : 1280 };
  const row = (type, tick, connection, label) => ({ name, ...dimensions, type, connection, label, qpcTicks: tick,
    qpcFrequency: 1000, elapsedMs: tick, utcMs: 1000 + tick });
  const log = [row("ready", 1, 0)], csv = ["qpcTicks,qpcFrequency,connection,frame"];
  const images = new Map();
  let last;
  for (const [tick, label, generation, data] of captures) {
    if (!data) {
      const entry = row(label ? "mark" : "absent", tick, generation, label);
      if (!label) entry.lastSeenMs = last.qpcTicks;
      log.push(entry);
      continue;
    }
    const pixels = sample(data, dimensions).toString("hex");
    const file = "image-" + tick + ".rgba";
    images.set(file, data);
    last = { ...row("frame", tick, generation, label), dxgiFormat: 28, zero: false,
      sample: pixels, changed: pixels !== last?.sample, frame: 0, file };
    log.push(last);
    csv.push([tick, 1000, generation, 0].join(","));
  }
  log.push(row("stopped", 100, last.connection));
  return inspectMonitor(side ? "widePartner" : "wideHost", log, csv.join("\n"), file => images.get(file), dimensions);
}

test("wide dual mode ends with both receivers stopped and detects even one stale unsampled pixel", () => {
  function texture(colour, height) {
    const data = Buffer.alloc(1080 * height * 4, Buffer.from([...colour, 255]));
    data.fill(0, 0, 4);
    data[7] = 120;
    return data;
  }
  const first = texture([200, 0, 0], 1280), wide = texture([0, 200, 0], 1280);
  const side = texture([0, 0, 200], 1920), moved = texture([0, 0, 190], 1920);
  const host = recording(false, [[10, "before", 1, first], [20, "switch3d", 1], [22, undefined, 1],
    [35, "unity", 2, wide], [50, "switch2d", 2], [55, undefined, 2], [65, "returned", 3, first]]);
  const partner = recording(true, [[15, "partner-before", 1, side], [40, "partner-unity", 1, moved],
    [70, "partner-returned", 1, side]]);
  const result = verifySwitch(host, partner, wide);
  assert.equal(result.switch3d.observedUnavailableMs, 13);
  assert.equal(result.switch2d.observedUnavailableMs, 10);
  assert.equal(result.partner.changes, 2);
  const bad = Buffer.from(first);
  bad[bad.length - 4] = 0;
  host.images.set(host.labels.returned.file, bad);
  assert.throws(() => verifySwitch(host, partner, wide));
});
