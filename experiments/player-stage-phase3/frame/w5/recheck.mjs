// Offline replay only. Read recorded measurements without starting any executable.
import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { checkDirectory, local, rows } from "../w4/check.mjs";
import { calibrationStatus } from "./load/calibrate.mjs";
import { analyzeLoad } from "./load/load.mjs";
import { analyzeUnityGpu } from "./load/unity.mjs";
import { analyzeRun, measurementWindow } from "./measure.mjs";
import { recheckSwitch } from "./recheck-switch.mjs";

function read(file) {
  assert.equal(realpathSync(file), file);
  return readFileSync(file, "utf8");
}

function only(list, label) {
  assert.equal(list.length, 1, "Expected one " + label);
  return list[0];
}

export function renderSummary(start, end, raf) {
  assert.equal(start.source, end.source);
  assert.deepEqual([start.label, end.label], ["start", "end"]);
  for (const row of [start, end]) {
    assert(Number.isFinite(row.beginMs) && Number.isFinite(row.endMs) && row.beginMs <= row.endMs);
    assert(Number.isSafeInteger(row.renderCount) && row.renderCount >= 0);
  }
  assert(end.beginMs > start.endMs);
  const count = end.renderCount - start.renderCount;
  assert(count > 0, "No 2D render progress");
  // Browser metrics are asynchronous snapshots. Use their actual receipt times.
  const browser = start.source === "browser";
  const durationMs = browser ? Date.parse(end.receivedAtIso) - Date.parse(start.receivedAtIso) :
    (end.beginMs + end.endMs - start.beginMs - start.endMs) / 2;
  assert(durationMs > 0, "No 2D measurement duration");
  const result = { source: start.source, count, durationMs, fps: count * 1000 / durationMs,
    boundaryReadMs: [start.endMs - start.beginMs, end.endMs - end.beginMs] };
  if (browser) return result;
  assert.equal(start.source, "stage");
  assert.equal(raf.length, end.samples);
  let prev = start.renderCount, previousRaf = start.rafDeltaSampleCount;
  const observed = [];
  for (const [render, index, delta] of raf) {
    assert(Number.isSafeInteger(render) && Number.isSafeInteger(index) && render > prev && index > previousRaf);
    assert(Number.isFinite(delta) && delta >= 0);
    prev = render;
    previousRaf = index;
    // A notification queued during the final IPC call can postdate the counter snapshot.
    if (render <= end.renderCount && index <= end.rafDeltaSampleCount) observed.push(delta);
  }
  const total = end.rafDeltaSampleCount - start.rafDeltaSampleCount;
  assert(Number.isSafeInteger(total) && total >= observed.length);
  observed.sort((a, b) => a - b);
  const at = p => observed[Math.ceil(observed.length * p) - 1] ?? null;
  return { ...result, raf: { total, observed: observed.length, missing: total - observed.length,
    afterSnapshot: raf.length - observed.length, p95Ms: at(.95), p99Ms: at(.99), maxMs: at(1) } };
}

export function verifyRun(run) {
  assert.match(run, /^w5-[A-Za-z0-9]{6}$/);
  const dir = resolve(import.meta.dirname, "../../stage/local", run);
  const log = rows(dir, "events.jsonl");
  const all = (event, key) => log.filter(row => row.event === event && (!key || row.key === key));
  const one = (event, key) => only(all(event, key), event);
  const setup = one("prepare");
  const { mode, build, width, height, dual, browser, durationMs } = setup;
  assert.equal(setup.dir, dir);
  assert.equal(setup.action, "--run");
  assert.equal(log.at(-1).event, "complete");
  assert.equal(all("failed").length, 0);
  assert(["2d", "3d", "2d-dual", "3d-dual", "2d-browser", "3d-default-dual", "switch-dual"].includes(mode));
  assert.deepEqual([width, height, dual, browser, durationMs],
    [1080, mode === "3d-default-dual" ? 1920 : 1280, mode.endsWith("-dual"), mode === "2d-browser", 30000]);
  const keys = dual ? ["host", "partner"] : ["host"];
  assert.equal(all("monitor").length, keys.length);
  const monitors = {};
  for (const key of keys) {
    const item = one("monitor", key);
    assert.match(item.directory, /^run-[A-Za-z0-9]{6}$/);
    const directory = join(local, item.directory);
    checkDirectory(directory);
    const info = JSON.parse(read(join(directory, "monitor.json")));
    for (const field of ["pid", "name", "width", "height"]) assert.equal(info[field], item[field]);
    assert.deepEqual([item.width, item.height], [width, key === "host" ? height : 1920]);
    const named = event => all(event).filter(row => row.name === item.name);
    const ready = only(named("player-ready"), "player start");
    assert.equal(ready.role, key === "host" ? "trackingHost" : "autonomousHost");
    const exit = only(all("player-exit").filter(row => row.pid === ready.pid), "player exit");
    assert.deepEqual([exit.code, exit.lock], [0, false]);
    const stopped = only(named("monitor-stopped"), "receiver stop");
    assert.deepEqual([stopped.pid, stopped.monitor], [item.pid, item.directory]);
    const inspections = named("inspected");
    assert.deepEqual([inspections[0].state, inspections.at(-1).state], ["absent", "absent"]);
    assert(inspections.some(row => row.state === "present" && row.width === item.width &&
      row.height === item.height && row.dxgiFormat === 28));
    monitors[key] = { ...info, directory };
  }
  if (dual) {
    assert.notEqual(monitors.host.name, monitors.partner.name);
    assert.notEqual(monitors.host.pid, monitors.partner.pid);
  }
  if (mode === "switch-dual") {
    assert.deepEqual(all("switch-image").map(row => row.label), ["before", "unity", "returned"]);
    return { run, mode, build, ...recheckSwitch(monitors) };
  }

  const window = measurementWindow({ directory: monitors.host.directory, durationMs });
  const recorded = one("window");
  for (const key of Object.keys(window)) assert.equal(recorded[key], window[key]);
  assert.deepEqual(all("interval").map(row => [row.label, row.offset]), [["start", 0], ["end", durationMs]]);
  const input = one("replay-ready"), done = one("replay-done");
  assert.deepEqual([input.recording, input.livePackets, input.total, done.sent], [7, 1800, 2190, 2190]);
  assert(done.received > 0 && done.received <= done.sent);
  const targets = one("processes").processes;
  const byPid = (a, b) => a.pid - b.pid;
  const load = analyzeLoad(read(join(dir, "load.csv")), window);
  const listed = load.processes.filter(p => p.role !== "monitor").map(({ pid, role }) => ({ pid, role }));
  assert.deepEqual(listed.sort(byPid), [...targets].sort(byPid));
  only(load.processes.filter(p => p.role === "monitor"), "load monitor");
  const recordedLoad = one("load");
  for (const key of ["groups", "subgroups", "sampleCount"]) assert.deepEqual(load[key], recordedLoad[key]);
  if (browser) {
    const ready = one("browser-ready"), finished = one("browser-finished"), closed = one("browser-closed");
    assert.equal(ready.clientId, finished.clientId);
    assert.deepEqual([ready.d3d11, finished.errors, finished.navigations, closed.clients, closed.exited],
      [true, 0, 1, 0, ready.processes.length]);
    assert.deepEqual(targets.filter(p => p.role.startsWith("receiver-browser-")).sort(byPid), ready.processes.sort(byPid));
  } else assert.equal(load.subgroups.browser, null);

  const stages = {};
  for (const key of keys) {
    const player = join(dir, key === "host" ? "trackingHost" : "autonomousHost");
    const unity = key === "host" && mode.startsWith("3d");
    const pidOf = role => only(targets.filter(p => p.role === key + "-" + role), key + "-" + role).pid;
    const pid = pidOf(unity ? "unity" : "sender");
    const base = join(player, (unity ? "unity." : "twod.") + pid);
    const { senderCsv, renderCsv } = one("files", key);
    assert.equal(senderCsv, base + ".sender.csv");
    assert.equal(renderCsv, unity ? base + ".render.csv" : null);
    const result = analyzeRun({ ...monitors[key], senderCsv, renderCsv: renderCsv ?? undefined, window });
    assert.equal(result.receiverPid, pidOf("receiver"));
    assert.deepEqual(result, one("performance", key).result);
    stages[key] = result;
    if (!unity) {
      const boundaries = all("render", key);
      assert.equal(boundaries.length, 2);
      assert.equal(boundaries[0].source, browser && key === "host" ? "browser" : "stage");
      const raf = boundaries[0].source === "stage" ? JSON.parse(read(join(player, "raf.json"))) : undefined;
      stages[key].twoD = renderSummary(...boundaries, raf);
    }
  }
  const { processes: _, ...loadSummary } = load;
  if (setup.unityGpu) {
    assert(mode === "3d" || mode === "3d-dual");
    const gpu = analyzeUnityGpu(read(join(dir, "unity-gpu.csv")), window);
    assert.equal(gpu.pid, stages.host.senderPid);
    assert.deepEqual(gpu, one("unity-gpu").result);
    loadSummary.unityGpu = gpu;
  } else if (mode === "3d") {
    const saved = JSON.parse(read(join(dir, "gpu-calibration.json")));
    const calibration = one("gpu-calibration");
    assert.equal(saved.pid, stages.host.senderPid);
    assert.equal(calibration.pid, saved.pid);
    assert.equal(calibration.samples, saved.samples.length);
    assert.equal(calibration.status, saved.status);
    assert.equal(calibrationStatus(saved.samples), saved.status);
    loadSummary.calibration = { status: saved.status, samples: saved.samples.length };
  }
  return { run, mode, build,
    input: { sent: done.sent, received: done.received, worstLateMs: done.worstLateMs, maxGapMs: done.maxGapMs },
    stages, load: loadSummary };
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  assert(process.argv.length >= 3, "Expected one or more w5-XXXXXX run names");
  for (const run of process.argv.slice(2)) console.log(JSON.stringify(verifyRun(run), null, 2));
}
