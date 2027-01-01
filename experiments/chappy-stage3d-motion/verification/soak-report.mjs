// node experiments/chappy-stage3d-motion/verification/soak-report.mjs apps/player-3d/local/soak-XXXXXX
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = file => readFileSync(join(process.argv[2], file), "utf8").trim();
const run = JSON.parse(read("run.json"));
const { processes, steadyMs, duration, sent, hand, memory } = run;
assert.deepEqual(processes.map(p => p.role), ["tracking", "host"]);
assert(processes.every(p => p.exited && p.after === "absent"));
assert(steadyMs >= duration && duration >= 8000 && run.gestures > 0 && run.timeouts.length === 0);
assert(memory.length >= Math.ceil(duration / 30000));
assert(sent > 0 && hand.seq >= sent - 2 && hand.count <= sent && hand.count > 0);
assert(processes[0].senderName !== processes[1].senderName && processes[0].pid !== processes[1].pid);
const round = value => Number(value.toFixed(3));
function stats(values) {
  assert(values.length && values.every(Number.isFinite));
  const sorted = [...values].sort((a, b) => a - b);
  return { first: round(values[0]), p95: round(sorted[Math.ceil(.95 * sorted.length) - 1]),
    max: round(sorted.at(-1)), last: round(values.at(-1)) };
}
function csv(name) {
  const [columns, ...lines] = read(name).split(/\r?\n/);
  const keys = columns.split(",");
  assert(lines.length);
  const rows = lines.map(line => {
    const fields = line.split(",");
    assert.equal(fields.length, keys.length);
    return fields;
  });
  return key => {
    const i = keys.indexOf(key);
    assert(i >= 0, key);
    return rows.map(fields => fields[i]);
  };
}
const prefix = p => p.role + "." + p.pid + ".";
const sender = processes.map(p => csv(prefix(p) + "sender.csv"));
const hz = +sender[0]("qpcFrequency")[0];
assert(hz > 0);
const clocks = sender.map(table => {
  assert(table("dropped").every(v => v === "0"));
  assert(table("sequence").every((v, i) => +v === i + 1));
  assert(table("qpcFrequency").every(v => +v === hz));
  const times = table("qpcTicks").map(v => +v * 1000 / hz);
  assert(times.every((v, i) => !i || v > times[i - 1]));
  return times;
});
const samples = csv(prefix(processes[0]) + "sender.input.csv")("sampleSeq").map(Number);
assert(samples.length === clocks[0].length && samples.at(-1) >= sent - 2 && samples.at(-1) <= sent);
assert(samples.every((v, i) => Number.isSafeInteger(v) && v >= 0 && (!i || v >= samples[i - 1])));
const unique = (seq, times) => times.filter((_, i) => seq[i] > 0 && seq[i] !== seq[i - 1]);
const gaps = times => stats(times.slice(1).map((v, i) => v - times[i]));
const face = unique(samples, clocks[0]);
// Use one common QPC interval for both senders. Exclude startup and the final held sample.
const start = Math.max(face[0], clocks[1][0]);
const end = Math.min(face.at(-1), clocks[1].at(-1));
assert(end - start > duration - 1000);
const outputs = processes.map((p, i) => {
  const times = clocks[i].filter(t => t >= start && t <= end);
  const usage = key => stats(memory.map(point => point.rows.find(row => row.Id === p.pid)[key] / 1048576));
  const render = csv(prefix(p) + "render.csv");
  assert(render("pixelWidth").every(v => +v === 1080) && render("pixelHeight").every(v => +v === 1920));
  const active = render("outputActive");
  assert(render("qpcTicks").every((v, k) => {
    const t = +v * 1000 / hz;
    return t < start || t > end || active[k] === "1";
  }));
  const gpu = csv(prefix(p) + "gpu.csv")("gpuWaitTicks");
  assert(gpu.length === clocks[i].length);
  const waits = gpu.filter((_, k) => clocks[i][k] >= start && clocks[i][k] <= end).map(v => +v * 1000 / hz);
  return { role: p.role, frames: times.length, fps: round((times.length - 1) * 1000 / (times.at(-1) - times[0])),
    gapMs: gaps(times), gpuWaitMs: stats(waits), workingMiB: usage("WorkingSet64"), privateMiB: usage("PrivateMemorySize64") };
});
const states = [...read("tracking.log").matchAll(/INPUT state=(\w+) .*?samples=(\d+) maxReceiveRenderMs=([\d.]+)/g)];
assert(states.some(m => m[1] === "Tracking"));
const last = states.at(-1);
// StageEvidence prints every transition and repeats the final state on disposal.
// A loss logged at the last consumed sample may be part of shutdown.
const losses = states.slice(0, -1).filter(m => m[1] === "Stale" || m[1] === "Disconnected");
const beforeLast = losses.filter(m => +m[2] < +last[2]);
const host = csv("host.csv");
const seq = host("frameSeq").map(Number);
const first = seq.findIndex(v => v > 0);
const final = seq.findLastIndex(v => v > 0);
assert(first >= 0 && seq[final] >= sent - 2 && seq[final] <= sent);
const fresh = unique(seq, host("nowMs").map(Number));
const endMouth = host("Mouth_A").slice(Math.max(first, final - 60), final + 1).map(Number);
assert(Math.max(...endMouth) - Math.min(...endMouth) > 5);
assert(host("poseId")[final] === "cinema-chin" && host("gestureId").includes("chin-dip"));
const summary = {
  startupMs: run.startupMs, steadyMs, commonMs: round(end - start), drainMs: run.drainMs, stopMs: run.stopMs,
  sent, maxSubmitGapMs: run.maxSubmitGapMs, hand, memorySamples: memory.length, outputs,
  face: { applied: face.length, lastSeq: samples.at(-1), gapMs: gaps(face), consumed: +last[2],
    maxReceiveRenderMs: +last[3], staleBeforeLast: beforeLast.filter(m => m[1] === "Stale").length,
    disconnectedBeforeLast: beforeLast.filter(m => m[1] === "Disconnected").length,
    transitionsAtLast: losses.filter(m => +m[2] === +last[2]).map(m => m[1]), finalState: last[1] },
  host: { applied: fresh.length, lastSeq: seq[final], gapMs: gaps(fresh), gestures: run.gestures,
    expiredFrames: seq.slice(first, final).filter(v => v <= 0).length, endMouth: stats(endMouth) }
};
console.log(JSON.stringify(summary, null, 2));
