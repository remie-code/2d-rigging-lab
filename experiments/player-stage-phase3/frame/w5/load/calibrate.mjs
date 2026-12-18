import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

function percent({ startTick, endTick, frequency, before, after }) {
  return (after - before) / ((endTick - startTick) / frequency) / 1e5;
}

// Recompute from raw counters when checking the saved JSON offline.
export function calibrationStatus(samples) {
  if (!Array.isArray(samples)) throw Error("Invalid calibration samples");
  for (const sample of samples) {
    const { startTick, endTick, frequency, before, after, pdhPct, estimatedPct } = sample;
    if (![startTick, endTick, frequency, before, after].every(n => Number.isSafeInteger(n) && n >= 0) ||
        !frequency || endTick <= startTick || !Number.isFinite(pdhPct) || pdhPct < 0 ||
        percent(sample) !== estimatedPct) throw Error("Invalid GPU calibration counters");
    if (after < before || endTick - startTick < 2.9 * frequency) return "unconfirmed";
  }
  const active = samples.filter(s => s.pdhPct >= 1 || s.estimatedPct >= 1);
  return active.length && active.every(s => s.pdhPct >= 1 && s.pdhPct <= 100 &&
    s.estimatedPct <= 100 && Math.abs(s.estimatedPct / s.pdhPct - 1) <= 0.2)
    ? "consistent-with-100ns" : "unconfirmed";
}

// A local consistency check, not a guarantee for other GPUs, nodes or drivers.
export async function calibrateGpu({ pid, outputPath }) {
  const result = { pid, status: "unconfirmed", samples: [] };
  try {
    if (!Number.isInteger(pid) || pid < 1 || pid > 0xffffffff) throw Error("Invalid Unity PID");
    const { stdout } = await promisify(execFile)(join(import.meta.dirname, "local", "calibrate.exe"),
      [String(pid)], { windowsHide: true, timeout: 7500 });
    for (const line of stdout.trim().split(/\r?\n/).filter(Boolean)) {
      const [startTick, endTick, frequency, before, after, pdhPct] = line.split(",").map(Number);
      const sample = { startTick, endTick, frequency, before, after, pdhPct };
      result.samples.push({ ...sample, estimatedPct: percent(sample) });
    }
    result.status = calibrationStatus(result.samples);
  } catch (error) {
    result.error = error.message;
  }
  try {
    await writeFile(outputPath, JSON.stringify(result, null, 2), { flag: "wx" });
  } catch (error) {
    result.saveError = error.message;
  }
  return result;
}
