import { spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { isDeepStrictEqual } from "node:util";

class CpuError extends Error {
  constructor(step) {
    super("Invalid replay CPU measurement");
    this.cpuStep = step;
  }
}

async function at(step, action) {
  try { return await action(); }
  catch (error) { throw error instanceof CpuError ? error : new CpuError(step); }
}

function requireValid(ok) {
  if (!ok) throw new Error("Invalid replay CPU measurement");
}

async function owned(io, player, partner) {
  const sessions = [player, partner];
  const trees = await Promise.all(sessions.map(s => io.processIds(s)));
  requireValid(trees.every((ids, i) => Array.isArray(ids) && ids.length >= 2 && ids[0] === sessions[i].pid));
  const all = trees.flat();
  requireValid(all.every(id => Number.isSafeInteger(id) && id > 0 && id !== process.pid) && new Set(all).size === all.length);
  return trees.map(([root, ...ids]) => [root, ...ids.sort((a, b) => a - b)]);
}

// raw is transient. Evidence includes only counts and aggregates, never
// individual process data, identifiers, absolute timestamps or paths.
export function cpuSummary(raw, sizes, start, duration, uncertaintyMs) {
  const { first, final, checks, logical, maxGap } = raw;
  const [host, peer] = sizes;
  requireValid([host, peer, logical, checks].every(n => Number.isSafeInteger(n) && n > 0));
  requireValid(checks >= Math.floor(duration / 1000) && maxGap > 0 && maxGap <= 1000);
  requireValid(uncertaintyMs >= 0 && uncertaintyMs <= 10);
  for (const edge of [first, final]) {
    requireValid(edge.values.length === host + peer + 1 && edge.after >= edge.before && edge.after - edge.before <= 30);
    for (const [time, bytes] of edge.values) {
      requireValid(Number.isSafeInteger(time) && time >= 0 && Number.isSafeInteger(bytes) && bytes > 0);
    }
  }
  const mid = edge => (edge.before + edge.after) / 2;
  const elapsedMs = mid(final) - mid(first);
  const startOffsetMs = mid(first) - start;
  const endOffsetMs = mid(final) - start - duration;
  requireValid(elapsedMs > 0 && Math.max(Math.abs(startOffsetMs), Math.abs(endOffsetMs)) <= 100);
  function group(from, count) {
    let ticks = 0, privateBytesStart = 0, privateBytesEnd = 0;
    for (let i = from; i < from + count; i++) {
      const [before, initial] = first.values[i], [after, last] = final.values[i];
      requireValid(after >= before);
      ticks += after - before;
      privateBytesStart += initial;
      privateBytesEnd += last;
    }
    const cpuMs = ticks / 10000; // GetProcessTimes: kernel + user, in 100 ns units.
    const cores = cpuMs / elapsedMs;
    return { count, cpuMs, cores, machinePercent: 100 * cores / logical, privateBytesStart, privateBytesEnd };
  }
  return {
    logical, elapsedMs, startOffsetMs, endOffsetMs, uncertaintyMs, checks, maxGapMs: maxGap,
    firstSpanMs: first.after - first.before, lastSpanMs: final.after - final.before,
    tracking: group(0, host), partner: group(host, peer), combined: group(0, host + peer),
    observerCpuMs: group(host + peer, 1).cpuMs
  };
}

function launch(trees) {
  const child = spawn("pwsh.exe", ["-NoProfile", "-NonInteractive", "-File", join(import.meta.dirname, "cpu.ps1")],
    { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  let failed = false;
  const fail = () => { failed = true; };
  child.on("error", fail);
  child.stdin.on("error", fail);
  child.stderr.on("data", fail);
  const exited = new Promise(resolve => child.once("close", code => resolve(code)));
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  async function request(data, timeout = 15000) {
    let timeoutHit = false;
    const timer = setTimeout(() => { timeoutHit = true; child.kill(); }, timeout);
    try {
      child.stdin.write(data + "\n");
      const { done, value } = await lines.next();
      if (timeoutHit) throw new CpuError("timeout");
      if (!done && /^!(tree|counter|sync|sample)$/.test(value)) throw new CpuError(value.slice(1));
      requireValid(!done && !failed && value.length < 65536);
      return value;
    } finally { clearTimeout(timer); }
  }
  async function close() {
    if (child.exitCode === null) child.kill();
    await exited;
  }
  async function sync() {
    requireValid(await request(JSON.stringify(trees)) === "ready");
    // Bracket each QPC reading with the Node monotonic clock. The shortest
    // round trip bounds conversion error without relying on system time.
    let best;
    for (let i = 0; i < 6; i++) {
      const before = performance.now();
      const stamp = Number(await request("sync"));
      const after = performance.now();
      const uncertaintyMs = (after - before) / 2;
      requireValid(Number.isFinite(stamp));
      if (!best || uncertaintyMs < best.uncertaintyMs) best = { offset: stamp - (before + after) / 2, uncertaintyMs };
    }
    requireValid(best.uncertaintyMs <= 10);
    return best;
  }
  async function sample(target, duration) {
    const result = await request(JSON.stringify([target, duration]), duration + 15000);
    const timer = setTimeout(() => child.kill(), 5000);
    try {
      if (await exited !== 0 || failed) throw new CpuError("exit");
      return at("parse", () => JSON.parse(result));
    } finally { clearTimeout(timer); }
  }
  return { sync, sample, close };
}

// A single-use timer. Only the two ownership queries run CIM, outside the
// measured window. The normal replay path always uses the full 30 seconds.
export async function prepareCpu({ io, player, partner }, duration = 30000) {
  requireValid(process.platform === "win32" && player.role === "trackingHost" && partner.role === "autonomousHost");
  requireValid(Number.isInteger(duration) && duration >= 500 && duration <= 30000);
  const trees = await at("prepare", () => owned(io, player, partner));
  const observer = launch(trees);
  try {
    const { offset, uncertaintyMs } = await at("sync", observer.sync);
    let used = false;
    async function measure(zero) {
      const lead = zero - performance.now();
      if (used || !Number.isFinite(zero) || lead < -50 || lead > 10000) throw new CpuError("lead");
      used = true;
      const target = zero + offset;
      const raw = await at("sample", () => observer.sample(target, duration));
      await at("owners", async () => requireValid(isDeepStrictEqual(await owned(io, player, partner), trees)));
      return at("summary", () => cpuSummary(raw, trees.map(ids => ids.length), target, duration, uncertaintyMs));
    }
    return { measure, close: observer.close };
  } catch (error) {
    await observer.close();
    throw error;
  }
}
