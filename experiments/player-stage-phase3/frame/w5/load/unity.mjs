import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { open } from "node:fs/promises";
import { join } from "node:path";

const header = "tick,frequency,pid,adapter,runningTime,pdhPct";
const integer = value => {
  assert(/^\d+$/.test(value) && Number.isSafeInteger(Number(value)), "Invalid Unity counter");
  return Number(value);
};

export async function startUnityGpu({ pid, outputPath }) {
  assert(Number.isInteger(pid) && pid > 0 && pid <= 0xffffffff);
  const file = await open(outputPath, "wx");
  let child;
  try {
    child = spawn(join(import.meta.dirname, "local", "unity-gpu-meter.exe"), [String(pid)], { windowsHide: true });
  } catch (error) {
    await file.close();
    throw error;
  }
  const ready = Promise.withResolvers();
  let csv = "", stderr = "", failure, stopping = false, closed = false;
  function fail(error) {
    if (failure) return;
    failure = error;
    ready.reject(error);
    if (!closed && child.pid && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
  for (const stream of [child, child.stdin, child.stdout, child.stderr]) stream.on("error", fail);
  child.stderr.on("data", chunk => { stderr += chunk; });
  child.stdout.on("data", chunk => {
    csv += chunk;
    if (csv.length > 1024 * 1024) fail(Error("Oversized Unity GPU trace"));
    if (csv.split("\n", 3).length >= 3) ready.resolve();
  });
  const done = new Promise(resolve => child.once("close", code => {
    closed = true;
    if (!stopping || code !== 0) fail(Error(stderr.trim() || `Unexpected Unity GPU meter exit ${code}`));
    resolve();
  })).then(async () => {
    try { await file.writeFile(csv); }
    finally { await file.close(); }
  }).catch(fail);
  const startup = setTimeout(() => fail(Error("Unity GPU startup timeout")), 7500);
  try { await ready.promise; }
  catch (error) { await done; throw error; }
  finally { clearTimeout(startup); }
  return {
    pid: child.pid,
    async stop() {
      const timer = setTimeout(() => fail(Error("Unity GPU stop timeout")), 5000);
      try {
        if (!stopping && !closed) child.stdin.end();
        stopping = true;
        await done;
        if (failure) throw failure;
        return { outputPath };
      } finally { clearTimeout(timer); }
    }
  };
}

export function analyzeUnityGpu(text, { startTick, endTick, frequency }) {
  const [start, end, hz] = [startTick, endTick, frequency].map(integer);
  assert(start < end && hz > 0);
  const [columns, ...lines] = text.trimEnd().split(/\r?\n/);
  assert.equal(columns, header);
  let pid, adapter, previous, weighted = 0, raw = 0, covered = 0, intervals = 0;
  let validRange = true;
  for (const line of lines) {
    const fields = line.split(",");
    assert.equal(fields.length, 6);
    const [tick, freq, processId, device, counter] = fields.slice(0, 5).map(integer);
    pid ??= processId;
    adapter ??= device;
    assert(pid > 0 && pid === processId && adapter === device && freq === hz, "Unity target changed");
    if (previous) {
      const delta = counter - previous.counter;
      const span = tick - previous.tick;
      const pdh = Number(fields[5]);
      assert(delta >= 0 && span > 0 && fields[5].trim() && Number.isFinite(pdh) && pdh >= 0,
        "Bad Unity 3D sample");
      const weight = Math.min(end, tick) - Math.max(start, previous.tick);
      if (weight > 0) {
        if (pdh > 100 || delta * hz > span * 1e7) validRange = false;
        raw += delta * weight / span;
        weighted += pdh * weight;
        covered += weight;
        intervals++;
      }
    } else assert.equal(fields[5], "");
    previous = { tick, counter };
  }
  assert.equal(covered, end - start, "Unity GPU trace does not cover window");
  const durationSec = covered / hz;
  const estimatedPct = raw / durationSec / 1e5, pdhPct = weighted / covered;
  const status = validRange && pdhPct >= 1 && Math.abs(estimatedPct / pdhPct - 1) <= 0.2
    ? "consistent-with-100ns" : "unconfirmed";
  return { pid, adapter, durationSec, sampleCount: intervals + 1, estimatedPct, pdhPct, status };
}
