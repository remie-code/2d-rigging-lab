import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { promisify } from "node:util";
import { inspect, local, model, present, start as startRuntime } from "./gpu-wait-runtime.mjs";
const directory = mkdtempSync(join(local, "gpu-wait-"));
console.log(directory);
const hash = path => createHash("sha256").update(readFileSync(join(local, "build-isolated/Stage3D_Data", path))).digest("hex");
const save = (name, data) => writeFileSync(join(directory, name + ".json"), JSON.stringify(data, null, 2));
save("build", { modelId: model.packageId, sha256: model.sha256,
  managed: hash("Managed/Assembly-CSharp.dll"), plugin: hash("Plugins/x86_64/StageSpout.dll") });

async function measure(pid) {
  assert(Number.isSafeInteger(pid) && pid > 0);
  const { stdout } = await promisify(execFile)("powershell.exe", ["-NoProfile", "-Command", `
    $ErrorActionPreference = 'Stop'
    $child = Get-Process -Id ${pid}
    Start-Sleep -Seconds 5
    $child.Refresh()
    $cpu = $child.TotalProcessorTime.Ticks
    $start = [Diagnostics.Stopwatch]::GetTimestamp()
    Start-Sleep -Seconds 20
    $child.Refresh()
    $end = [Diagnostics.Stopwatch]::GetTimestamp()
    $elapsed = $child.TotalProcessorTime.Ticks - $cpu
    @{start=$start;end=$end;hz=[Diagnostics.Stopwatch]::Frequency;cpuTicks=$elapsed} | ConvertTo-Json -Compress
  `], { windowsHide: true });
  return JSON.parse(stdout);
}

function rows(path) {
  return readFileSync(path, "utf8").trim().split(/\r?\n/).slice(1).map(line => line.split(",").map(Number));
}
function distribution(values) {
  values.sort((a, b) => a - b);
  const at = p => values[Math.ceil(values.length * p) - 1];
  return { median: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) };
}
async function run(index, phase) {
  const name = "RiggingLab-Stage-test-" + randomUUID();
  const absent = { state: "absent", name };
  const prefix = join(directory, String(index));
  const runtime = await startRuntime(name, prefix, phase ? {
    STAGE_TEST_GPU_WAIT_PHASE: phase, STAGE_TEST_GPU_WAIT_MS: "1500", STAGE_TEST_GPU_WAIT_FRAME: "30"
  } : {});
  const pid = runtime.pid;
  let sample, probe;
  try {
    if (phase) {
      probe = promisify(execFile)(process.argv[3], [name, prefix + ".probe.csv"], { windowsHide: true });
      probe.catch(() => {}); // Report probe failure after the player has released the sender.
    }
    await runtime.setOutput(true);
    assert.deepEqual(await inspect(name), present(name));
    if (phase) {
      await wait(1100);
      await runtime.ping();
      assert.deepEqual(await inspect(name), present(name));
      await wait(2000);
    } else sample = await measure(pid);
    await runtime.ping();
  } finally {
    const stopStarted = performance.now();
    try {
      await runtime.stop();
    } catch (error) {
      save(index + ".stop-failure", { pid, name, sample, error: error.message, exitConfirmed: runtime.exitConfirmed,
        stopMs: performance.now() - stopStarted, stoppedReply: runtime.stopped, cleanExit: runtime.exited,
        inspection: await inspect(name).catch(e => e.message) });
      throw error;
    }
    assert.deepEqual(await inspect(name), absent);
  }
  const path = prefix + "." + pid;
  const sent = rows(path + ".sender.csv"), gpu = rows(path + ".gpu.csv");
  const hz = sent[0][1];
  assert.equal(sent.length, gpu.length);
  assert(sent.every(([t, frequency, seq, lost], i) =>
    t > (sent[i - 1]?.[0] ?? 0) && frequency === hz && seq === i + 1 && lost === 0 &&
    gpu[i][0] === seq && gpu[i][1] >= 0 && gpu[i][2] > 0));
  const threads = [...new Set(gpu.map(row => row[2]))];
  if (phase) {
    await probe;
    assert(sent.length > 31 && gpu[29][1] >= 1.48 * hz);
    const end = sent[29][0], start = end - gpu[29][1];
    const acquired = rows(prefix + ".probe.csv");
    assert(acquired.every(([, frequency, ok]) => hz === frequency && [0, 1].includes(ok)));
    const during = acquired.filter(([t]) => t > start + hz / 10 && t < end - hz / 10);
    const acquiredAfter = acquired.filter(([t, , ok]) => t > end && t < sent[30][0] && ok).length;
    const renders = rows(path + ".render.csv").filter(([t]) => t > start && t < end).length;
    const result = { pid, name, phase, threads, renders, waitMs: gpu[29][1] * 1000 / hz,
      attempted: during.length, acquired: during.filter(row => row[2]).length, acquiredAfter,
      resumedFrames: sent.length - 30 };
    save(index, result);
    console.log(result);
    assert(threads.length === 1 && renders > 10 && during.length > 10 && acquiredAfter > 0);
    assert(phase === "private" ? result.acquired > 0 : result.acquired === 0);
    return result;
  }
  const { start, end, cpuTicks } = sample;
  assert.equal(sample.hz, hz);
  const seconds = (end - start) / hz;
  assert(seconds >= 19.95 && cpuTicks > 0);
  const window = sent.filter(([t]) => t >= start && t < end);
  assert(window.length > 1);
  const result = { pid, name, sample, seconds, frames: window.length, fps: window.length / seconds,
    cpuPercent: cpuTicks / 1e5 / seconds,
    intervalMs: distribution(window.slice(1).map(([t], i) => (t - window[i][0]) * 1000 / hz)),
    gpuMs: distribution(window.map(([, , seq]) => gpu[seq - 1][1] * 1000 / hz)),
    threads };
  save(index, result);
  console.log(result);
  return result;
}
const runs = [];
if (process.argv[3]) {
  for (const phase of ["private", "shared"]) runs.push(await run(phase, phase));
} else {
  for (let i = 1; i <= 3; i++) runs.push(await run(i));
  const summary = {};
  for (const key of ["fps", "cpuPercent", "intervalMs.median", "intervalMs.p95", "intervalMs.p99",
    "gpuMs.median", "gpuMs.p95", "gpuMs.p99", "gpuMs.max"]) {
    const [min, median, max] = runs.map(run => key.split(".").reduce((value, part) => value[part], run))
      .sort((a, b) => a - b);
    summary[key] = { min, median, max };
  }
  save("summary", summary);
  console.table(summary);
}
save("runs", runs);
