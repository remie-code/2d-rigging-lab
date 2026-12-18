// node experiments/player-stage-phase3/stage/w5.mjs player-XXXXXX 3d [--run]
// Each invocation creates one isolated test. No --run means CPU-only preflight.
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { prepareTracking, verifyTracking } from "../input/w3-playback.mjs";
import { openTab } from "../frame/w5/browser.mjs";
import { startLoad, analyzeLoad } from "../frame/w5/load/load.mjs";
import { analyzeRun, measurementWindow, startMeasurement } from "../frame/w5/measure.mjs";
import { disableOutputs, json, verifyPackage, withPlayer } from "./w3-player.mjs";
import { button, choose, register } from "./w4-dual-common.mjs";
import { checkSpace, local, prepareRole } from "./w4-dual-fixtures.mjs";
import { inspect, isolatedHelper, setOutputs } from "./w4-dual-output.mjs";
import { packets, startInput } from "./w5-input.mjs";
import { processes, renderBoundary } from "./w5-metrics.mjs";

const [build, mode, action = "--prepare", ...extra] = process.argv.slice(2);
const unityGpu = extra.length === 1 && extra[0] === "--unity-gpu";
assert((extra.length === 0 || (unityGpu && ["3d", "3d-dual"].includes(mode))) &&
  ["--prepare", "--run"].includes(action));
assert(["3d", "3d-dual", "2d", "2d-dual", "2d-browser", "3d-default-dual", "switch-dual"].includes(mode));
assert.match(build, /^player-[a-zA-Z0-9]{6}$/);
checkSpace();
const dir = mkdtempSync(join(local, "w5-"));
const kind = mode.startsWith("3d") ? "3d" : "2d";
const dual = mode.endsWith("-dual"), browser = mode === "2d-browser", switching = mode === "switch-dual";
const width = 1080, height = mode === "3d-default-dual" ? 1920 : 1280;
const durationMs = 30000;
const origin = performance.now();
const sessions = [];
function record(event, data = {}) {
  const line = JSON.stringify({ event, elapsedMs: Math.round(performance.now() - origin),
    utc: new Date().toISOString(), ...data });
  appendFileSync(join(dir, "events.jsonl"), line + "\n");
  console.log(line);
}

async function setup(config) {
  const { control, kind, dimensions, key, name, record } = config;
  const model = await register(config, kind);
  await choose(control, model);
  if (switching && key === "host") {
    config.two = model;
    config.three = await register(config, "3d", model.characterId);
  }
  if (kind === "3d") {
    await verifyTracking(config);
    await button(control.locator("nav"), "Overview").click();
  }
  const logicalWidth = dimensions.height === 1280 ? 1620 : 1080;
  const frame = { logicalWidth, logicalHeight: 1920, pixelWidth: dimensions.width, pixelHeight: dimensions.height };
  const applied = await control.evaluate(frame => window.runtimePlayer.outputs.setFrame(frame), frame);
  assert.deepEqual(applied.frame, frame);
  assert.equal(applied.frameError, null);
  await setOutputs(config, config.browser, true);
  const stream = await startMeasurement({ name, ...dimensions, record });
  config.stream = stream;
  record("monitor", { key, name, ...dimensions, pid: stream.pid, directory: basename(stream.directory) });
}

async function measure() {
  const [host] = sessions;
  let tab, load, input, meter;
  try {
    if (browser) tab = await openTab({ control: host.control, record, width, height });
    for (const session of sessions) await session.stream.capture("warmup");
    const targets = [...(await Promise.all(sessions.map(processes))).flat(), ...(tab?.processes ?? []),
      { role: "runner", pid: process.pid }];
    if (unityGpu) {
      const { startUnityGpu } = await import("../frame/w5/load/unity.mjs");
      const { pid } = targets.find(item => item.role === "host-unity");
      meter = await startUnityGpu({ pid, outputPath: join(dir, "unity-gpu.csv") });
      targets.push({ pid: meter.pid, role: "runner" });
    }
    record("processes", { processes: targets });
    if (mode === "3d" && !unityGpu) {
      const { calibrateGpu } = await import("../frame/w5/load/calibrate.mjs");
      const { pid } = targets.find(item => item.role === "host-unity");
      const gpu = await calibrateGpu({ pid, outputPath: join(dir, "gpu-calibration.json") });
      record("gpu-calibration", { pid, status: gpu.status, samples: gpu.samples.length });
    }
    load = await startLoad({ processes: targets, outputPath: join(dir, "load.csv") });
    input = await startInput(host);
    for (const [label, offset] of [["start", 0], ["end", durationMs]]) {
      await wait(Math.max(0, input.zero + offset - performance.now()));
      if (!offset) for (const session of sessions) session.stream.mark(label);
      record("interval", { label, offset, lateMs: performance.now() - input.zero - offset });
      await Promise.all(sessions.map(session => renderBoundary(session, label)));
      if (offset) {
        await wait(250);
        for (const session of sessions) session.stream.mark(label);
      }
    }
    await wait(300);
    for (const session of sessions) await session.stream.capture("cooldown");
    await input.finish();
  } finally {
    const done = await Promise.allSettled([load?.stop(), input?.close()]);
    if (meter) done.push(...await Promise.allSettled([meter.stop()]));
    await tab?.close();
    for (const result of done) if (result.status === "rejected") throw result.reason;
  }
}

async function launch(configs, index = 0) {
  if (index === configs.length) {
    if (switching) return (await import("./w5-switch.mjs")).switchModels(sessions, record);
    return measure();
  }
  const options = configs[index];
  try {
    await withPlayer(options, async session => {
      sessions.push(session);
      try {
        await setup(session);
        await launch(configs, index + 1);
      } finally {
        await session.stream?.stop();
      }
    });
  } finally {
    await inspect(options, false);
  }
}

async function analyze() {
  const window = measurementWindow({ directory: sessions[0].stream.directory, durationMs });
  record("window", window);
  for (const { key, name, stream, dimensions, files } of sessions) {
    record("files", { key, ...files, renderCsv: files.renderCsv ?? null });
    const result = analyzeRun({ directory: stream.directory, name, ...dimensions, ...files, window });
    record("performance", { key, result });
  }
  const load = analyzeLoad(readFileSync(join(dir, "load.csv"), "utf8"), window);
  record("load", { groups: load.groups, subgroups: load.subgroups, sampleCount: load.sampleCount });
  if (unityGpu) {
    const { analyzeUnityGpu } = await import("../frame/w5/load/unity.mjs");
    record("unity-gpu", { result: analyzeUnityGpu(readFileSync(join(dir, "unity-gpu.csv"), "utf8"), window) });
  }
}

async function main() {
  record("prepare", { build, mode, dir, kind, dual, browser, width, height, durationMs, action, unityGpu });
  const appDir = await verifyPackage(build, dir, false);
  assert.equal(isolatedHelper(appDir).generation, "w4c");
  record("verified", json(join(local, build, "manifest.json")).sha256);
  const configs = [];
  for (const role of dual ? ["trackingHost", "autonomousHost"] : ["trackingHost"]) {
    const path = join(dir, role);
    mkdirSync(path);
    const primary = role === "trackingHost";
    const options = prepareRole({ appDir, dir: path, record, role, prepareInput: primary });
    if (primary) {
      if (!switching) Object.assign(options, await prepareTracking(options));
      disableOutputs(options.slot);
    }
    configs.push({ ...options, key: primary ? "host" : "partner", browser: primary && browser,
      kind: primary ? kind : "2d", dimensions: { width, height: primary ? height : 1920 }, measureFrames: !switching });
  }
  assert.equal(packets().length, 2190);
  if (action !== "--run") return;
  for (const config of configs) await inspect(config, false);
  await launch(configs);
  if (!switching) await analyze();
}

try {
  await main();
  record("complete");
} catch (error) {
  record("failed", { code: error.code ?? error.name });
  throw error;
}
