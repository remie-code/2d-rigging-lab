import { createHash } from "node:crypto";
import { cpus } from "node:os";

export const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

export function selectWindow(input, revision, { start, warmup, frames }) {
  const expected = { 2242: "self-r2242", 844: "chappy-r844" }[revision];
  if (!expected || input.modelId !== expected) throw new Error("Input / export revision mismatch");
  if (![start, warmup, frames].every(Number.isSafeInteger) ||
      start < 0 || warmup < 1 || frames < 1 || start + warmup + frames > input.frames.length) {
    throw new RangeError("Invalid or incomplete frame window");
  }
  return input.frames.slice(start, start + warmup + frames);
}

function checkProfile(profile, deep) {
  if (profile.evaluationCacheStatus !== "hit" ||
      profile.compiledEvaluatorFrameCount !== 1 || profile.compiledRenderFrameCount !== 1 ||
      profile.transientCompileCount !== 0 || profile.transientInstanceCount !== 0 ||
      profile.publicSnapshotMaterializationCount !== 0 ||
      (profile.runtimeCoreProfile !== undefined) !== deep ||
      (deep && profile.runtimeCoreProfile.publicSnapshotMaterializationCount !== 0)) {
    throw new Error("Expected cached render-frame evaluation with the requested profiling mode");
  }
}

export function measure(evaluate, frames, warmup, deep) {
  for (const frame of frames.slice(0, warmup)) checkProfile(evaluate(frame), deep);
  const rows = [];
  const logicalCpus = cpus().length;
  const before = process.memoryUsage();
  const cpuStart = process.cpuUsage();
  const start = performance.now();
  for (let i = warmup; i < frames.length; i++) {
    const frame = frames[i];
    const frameStart = performance.now();
    const profile = evaluate(frame);
    const stageDurationMs = performance.now() - frameStart;
    rows.push({ frameIndex: frame.frameIndex, stageDurationMs, ...profile });
  }
  const elapsedMs = performance.now() - start;
  const cpuUs = process.cpuUsage(cpuStart);
  const after = process.memoryUsage();
  const processPeakRssKiB = process.resourceUsage().maxRSS;
  for (const row of rows) checkProfile(row, deep);
  return {
    elapsedMs, cpuUs, logicalCpus,
    cpuPercentOfMachine: (cpuUs.user + cpuUs.system) / (10 * elapsedMs * logicalCpus),
    memoryBytes: { before, after }, processPeakRssKiB, rows
  };
}

function distribution(samples) {
  if (!samples.every(value => Number.isFinite(value) && value >= 0)) {
    throw new Error("Invalid timing sample");
  }
  samples.sort((a, b) => a - b);
  const n = samples.length;
  return {
    median: (samples[Math.floor((n - 1) / 2)] + samples[Math.floor(n / 2)]) / 2,
    p95: samples[Math.ceil(n * 0.95) - 1],
    max: samples[n - 1]
  };
}

function timings(rows) {
  return Object.fromEntries(Object.keys(rows[0]).filter(key => key.endsWith("DurationMs"))
    .map(key => [key, distribution(rows.map(row => row[key]))]));
}

export function summarize(rows) {
  return {
    count: rows.length, stage: timings(rows),
    ...(rows[0].runtimeCoreProfile && { core: timings(rows.map(row => row.runtimeCoreProfile)) })
  };
}
