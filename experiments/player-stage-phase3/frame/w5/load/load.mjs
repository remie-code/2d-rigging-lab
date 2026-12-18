import { spawn } from "node:child_process";
import { once } from "node:events";
import { createWriteStream } from "node:fs";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";

const header = "tick,frequency,utcMs,pid,role,cpu100ns,workingSetBytes,privateBytes,gpu100ns";
const validRole = role => typeof role === "string" && /^[a-z0-9-]+$/i.test(role);
function check(ok, message) {
  if (!ok) throw Error(message);
}

// The caller owns the process tree. No executable-name search or process enumeration.
export async function startLoad({ processes, outputPath, gpu = true, startupMs = 5000, stopMs = 5000 }) {
  for (const ms of [startupMs, stopMs]) check(Number.isSafeInteger(ms) && ms > 0 && ms <= 60000, "Invalid timeout");
  const pids = new Set();
  const args = [gpu ? "gpu" : "cpu"];
  for (const { pid, role } of processes) {
    check(Number.isInteger(pid) && pid > 0 && pid <= 0xffffffff && !pids.has(pid), "Invalid or duplicate PID");
    check(validRole(role) && role !== "monitor", "Invalid role");
    pids.add(pid);
    args.push(String(pid), role);
  }
  check(pids.size, "No targets");
  const destination = createWriteStream(outputPath, { flags: "wx" });
  await once(destination, "open");
  let child;
  try {
    child = spawn(join(import.meta.dirname, "local", "load.exe"), args, { windowsHide: true });
  } catch (error) {
    destination.destroy();
    throw error;
  }
  let stderr = "";
  child.stderr.on("data", chunk => { stderr += chunk; });
  const ready = Promise.withResolvers();
  let failure, stopping = false, finished = false;
  function fail(error) {
    if (failure) return;
    failure = error;
    ready.reject(error);
    if (!finished && child.pid && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    destination.destroy();
  }
  child.on("error", fail);
  child.stdin.on("error", fail);
  const closed = new Promise(resolve => child.once("close", (code, signal) => {
    finished = true;
    if (!stopping || code !== 0) fail(Error(stderr.trim() || `Unexpected load.exe exit ${signal ?? code}`));
    resolve();
  }));
  const saved = pipeline(child.stdout, destination).catch(fail);
  const completion = Promise.all([closed, saved]);
  let lines = 0;
  child.stdout.on("data", chunk => {
    lines += chunk.toString().split("\n").length - 1;
    if (lines >= pids.size + 2) ready.resolve();
  });
  const startup = setTimeout(() => fail(Error("Load monitor startup timeout")), startupMs);
  try {
    await ready.promise;
  } catch (error) {
    await completion;
    throw error;
  } finally { clearTimeout(startup); }
  return {
    async stop() {
      const timer = setTimeout(() => fail(Error("Load monitor stop timeout")), stopMs);
      try {
        if (!stopping && !finished) child.stdin.end();
        stopping = true;
        await completion;
        if (failure) throw failure;
        return { outputPath };
      } finally { clearTimeout(timer); }
    }
  };
}

function uint(raw) {
  check(/^\d+$/.test(raw) && Number.isSafeInteger(Number(raw)), "Invalid counter");
  return Number(raw);
}

function parse(text, frequency) {
  const [columns, ...lines] = text.trimEnd().split(/\r?\n/);
  check(columns === header, "Unexpected load CSV");
  const rows = [];
  const roles = new Map();
  for (const line of lines) {
    const fields = line.split(",");
    check(fields.length === 9, "Invalid load row");
    const [tick, hz, , pid] = fields.slice(0, 4).map(uint);
    const role = fields[4];
    check(hz === frequency && pid > 0 && validRole(role), "Bad frequency, PID or role");
    if (rows.at(-1)?.tick !== tick) {
      check(!rows.length || rows.at(-1).tick < tick, "Unordered samples");
      rows.push({ tick, values: new Map() });
    }
    const values = rows.at(-1).values;
    check(!values.has(pid) && (!roles.has(pid) || roles.get(pid) === role), "Duplicate PID or changed role");
    roles.set(pid, role);
    const gpu = fields[8] ? fields[8].split("|").map(uint) : [];
    values.set(pid, [...fields.slice(5, 8).map(uint), ...gpu]);
  }
  check(rows.length >= 2 && rows.every(row => row.values.size === roles.size), "Incomplete process samples");
  return { rows, roles };
}

function summarize(rows, ids, start, end, frequency) {
  if (!ids.length) return null;
  let cpu = 0, working = 0, committed = 0, gpuStatus = "estimated";
  const n = rows[0].values.get(ids[0]).length - 3;
  const nodes = Array(n).fill(0);
  for (let i = 1; i < rows.length; ++i) {
    const a = rows[i - 1], b = rows[i];
    const from = Math.max(a.tick, start), to = Math.min(b.tick, end);
    const fraction = (to - from) / (b.tick - a.tick);
    const midpoint = ((from - a.tick) + (to - a.tick)) / (2 * (b.tick - a.tick));
    const delta = Array(n).fill(0);
    for (const pid of ids) {
      const left = a.values.get(pid), right = b.values.get(pid);
      check(right[0] >= left[0], "CPU counter reset");
      cpu += (right[0] - left[0]) * fraction;
      working += (left[1] + (right[1] - left[1]) * midpoint) * (to - from);
      committed += (left[2] + (right[2] - left[2]) * midpoint) * (to - from);
      if (!n || left.length !== n + 3 || right.length !== n + 3) {
        gpuStatus = "missing";
        continue;
      }
      for (let j = 0; j < n; ++j) {
        const elapsed = right[3 + j] - left[3 + j];
        if (elapsed < 0) gpuStatus = "reset";
        delta[j] += elapsed;
      }
    }
    for (let j = 0; j < n; ++j) {
      if (delta[j] * frequency > (b.tick - a.tick) * 1e7) gpuStatus = "out-of-range";
      nodes[j] += delta[j] * fraction;
    }
  }
  const seconds = (end - start) / frequency;
  if (gpuStatus === "estimated" && nodes.every(time => time === 0)) gpuStatus = "no-activity";
  return {
    cpuCores: cpu / 1e7 / seconds,
    workingSetMiB: working / (end - start) / 1048576,
    privateMiB: committed / (end - start) / 1048576,
    gpuBusiestNodePct: gpuStatus === "estimated" ? Math.max(...nodes) / 1e5 / seconds : null,
    gpuStatus
  };
}

export function analyzeLoad(csvText, { startTick, endTick, frequency }) {
  const start = uint(startTick), end = uint(endTick), hz = uint(frequency);
  check(start < end && hz > 0, "Invalid measurement interval");
  const { rows, roles } = parse(csvText, hz);
  const first = rows.findLastIndex(row => row.tick <= start);
  const last = rows.findIndex(row => row.tick >= end);
  check(first >= 0 && last > first, "Samples do not cover measurement interval");
  const samples = rows.slice(first, last + 1);
  const stats = ids => summarize(samples, ids, start, end, hz);
  const groups = { player: [], receiver: [], monitor: [], runner: [] };
  const browser = [], spout = [];
  const processes = Array.from(roles, ([pid, role]) => {
    const group = role === "monitor" || role === "runner" ? role
      : /-receiver$|^receiver-/.test(role) ? "receiver" : "player";
    groups[group].push(pid);
    if (group === "receiver") (role.startsWith("receiver-browser-") ? browser : spout).push(pid);
    return { pid, role, ...stats([pid]) };
  });
  for (const group of Object.keys(groups)) groups[group] = stats(groups[group]);
  const maxGapSec = samples.reduce((gap, row, i) =>
    i ? Math.max(gap, (row.tick - samples[i - 1].tick) / hz) : gap, 0);
  const subgroups = { browser: stats(browser), spout: stats(spout) };
  return { durationSec: (end - start) / hz, sampleCount: samples.length, maxGapSec, groups, subgroups, processes };
}
