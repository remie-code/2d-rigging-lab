import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import { assertPrivateExecutable } from "../../../player-2d-spout/stage-guards.mjs";
import { validateLabel, validateProbe, validateSender, validateSize } from "../receiver/check.mjs";

const local = join(import.meta.dirname, "local");
const executable = join(local, "build/monitor-isolated.exe");
const sha256 = "84f2ec427b9508e410b8e1c9ac4e4326ecf878575a87407d44a6c690249fd168";

export function validateMonitorRow(row, options) {
  const { name, width, height } = options;
  assert.deepEqual([row.name, row.width, row.height], [name, width, height]);
  assert(["ready", "frame", "mark", "absent", "stopped"].includes(row.type));
  assert(Number.isSafeInteger(row.connection) && row.connection >= 0);
  assert(Number.isSafeInteger(row.qpcTicks) && row.qpcTicks > 0);
  assert(Number.isSafeInteger(row.qpcFrequency) && row.qpcFrequency > 0);
  assert(Number.isFinite(row.elapsedMs) && row.elapsedMs >= 0);
  assert(Number.isFinite(row.utcMs) && row.utcMs > 0);
  if (row.label !== undefined) validateLabel(row.label);
  if (row.type === "frame") {
    validateProbe(row, options);
    assert(row.connection > 0);
    assert.match(row.sample, /^[a-f0-9]{3072}$/);
    assert.equal(row.zero, /^0+$/.test(row.sample));
    assert.equal(typeof row.changed, "boolean");
    if (row.label || row.file) assert.match(row.file, /^image-[1-9][0-9]*\.rgba$/);
  }
}

export async function startMonitor({ name, width, height, record = () => {} }) {
  validateSender(name);
  validateSize({ width, height });
  mkdirSync(local, { recursive: true });
  assert.equal(realpathSync(local), local);
  assert.equal(realpathSync(executable), executable);
  assertPrivateExecutable(executable, sha256);
  const directory = mkdtempSync(join(local, "run-"));
  const log = join(directory, "monitor.jsonl");
  const child = spawn(executable, [name, String(width), String(height)], {
    cwd: directory, windowsHide: true, stdio: ["pipe", "pipe", "pipe"]
  });
  const lines = createInterface({ input: child.stdout });
  const pid = child.pid;
  const report = (event, details = {}) => record("monitor-" + event, {
    name, pid, monitor: basename(directory), nodeMs: performance.now(), ...details
  });
  let failure, stopping, stopped = false, ready = false, detail = "";
  let previous = 0;
  const pending = new Map();
  const labels = new Set();
  const exit = new Promise(resolve => child.once("close", (code, signal) => {
    if (code !== 0 || !stopping || !stopped || detail || pending.size) {
      fail(new Error("Monitor exited unexpectedly: " + (signal ?? code) + " " + detail));
    }
    resolve();
  }));
  function fail(error) {
    failure ??= error;
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer);
      reject(failure);
    }
    pending.clear();
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }

  child.stderr.on("data", data => { detail = (detail + data).slice(-1024); });
  for (const emitter of [child, lines, child.stdin, child.stderr]) emitter.on("error", fail);
  lines.on("line", line => {
    try {
      const row = JSON.parse(line);
      validateMonitorRow(row, { name, width, height });
      assert(row.qpcTicks >= previous && !stopped);
      previous = row.qpcTicks;
      assert.equal(row.type === "ready", !ready);
      ready = true;
      if (row.type === "stopped") stopped = true;
      appendFileSync(log, line + "\n");
      if (!row.label && row.type !== "ready") return;
      const key = row.label ?? "ready";
      const request = pending.get(key);
      assert(request && row.type === request.type, "Unmatched monitor response " + key);
      clearTimeout(request.timer);
      pending.delete(key);
      request.resolve(row);
    } catch (error) {
      fail(error);
    }
  });

  function request(cmd, label, type) {
    if (failure) throw failure;
    assert(!stopping);
    validateLabel(label);
    assert(!labels.has(label), "Duplicate monitor label " + label);
    labels.add(label);
    const promise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => fail(new Error("Monitor timed out: " + label)), 10000);
      pending.set(label, { type, resolve, reject, timer });
      if (cmd) child.stdin.write(cmd + " " + label + "\n");
    });
    // mark() is a synchronous click hook. Unobserved failures still surface at stop().
    promise.catch(() => {});
    return promise;
  }
  function mark(label) {
    request("mark", label, "mark");
    report("mark", { label });
  }
  async function observe(cmd, label, type) {
    const row = await request(cmd, label, type);
    report(cmd, { label, connection: row.connection, qpcTicks: row.qpcTicks, file: row.file });
    return row;
  }
  function stop() {
    return stopping ??= (async () => {
      if (child.stdin.writable) child.stdin.end("stop\n");
      const timeout = setTimeout(() => fail(new Error("Monitor shutdown timeout")), 5000);
      await exit.finally(() => clearTimeout(timeout));
      if (failure) throw failure;
      report("stopped");
    })();
  }
  try {
    await request(null, "ready", "ready");
    writeFileSync(join(directory, "monitor.json"), JSON.stringify({ name, pid, width, height, sha256 }, null, 2));
    report("ready", { width, height, sha256 });
    return {
      directory, pid, mark, stop,
      capture: label => observe("capture", label, "frame"),
      expectAbsent: label => observe("absent", label, "absent")
    };
  } catch (error) {
    fail(error);
    await exit;
    throw error;
  }
}
