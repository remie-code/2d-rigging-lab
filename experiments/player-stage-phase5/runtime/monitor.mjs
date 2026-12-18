import { spawn } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { assertPrivateExecutable } from "../../player-2d-spout/stage-guards.mjs";
import { validateMonitorRow } from "../../player-stage-phase3/frame/w4/monitor.mjs";
import { validateLabel } from "../../player-stage-phase3/frame/receiver/check.mjs";
import { bounded, ensure } from "../../player-stage-phase4/verify/observe/common.mjs";
import { regular } from "../../player-stage-phase4/verify/runtime/guard.mjs";
import { scope } from "./guard.mjs";

// Phase 3's JS launcher always writes to frame/w4/local. Keep the same private
// native receiver and protocol, but give it an empty directory in this run.
const build = resolve(import.meta.dirname, "../../player-stage-phase3/frame/w4/local/build");
const digest = "84f2ec427b9508e410b8e1c9ac4e4326ecf878575a87407d44a6c690249fd168";
export const size = { width: 1080, height: 1280 };

export async function receiver(slot, dir) {
  const { name } = scope(slot, dir);
  const executable = regular(join(build, "monitor-isolated.exe"));
  assertPrivateExecutable(executable, digest);
  mkdirSync(join(dir, "receiver"));
  const cwd = regular(join(dir, "receiver"), true);
  const child = spawn(executable, [name, String(size.width), String(size.height)], {
    cwd, windowsHide: true, stdio: ["pipe", "pipe", "pipe"]
  });
  const exit = new Promise(resolve => child.once("close", code => resolve(code)));
  let failed = false, pending, visible = 0, stopping = false;
  const rows = [];
  const lines = createInterface({ input: child.stdout });
  function fail() {
    failed = true;
    pending?.reject(Error("Receiver failed"));
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
  for (const emitter of [child, lines, child.stdin, child.stderr]) emitter.on("error", fail);
  child.stderr.on("data", fail);
  child.on("close", () => { if (!stopping || pending) fail(); });
  lines.on("line", line => {
    try {
      const row = JSON.parse(line);
      validateMonitorRow(row, { name, ...size });
      rows.push(row);
      appendFileSync(join(cwd, "monitor.jsonl"), line + "\n");
      if (row.type === "frame") visible = row.zero ? 0 : row.connection;
      if (row.type === "absent") visible = 0;
      if (!row.label && row.type !== "ready") return;
      ensure(pending && pending.label === row.label && pending.type === row.type, "Unexpected monitor reply");
      pending.resolve(row);
      pending = undefined;
    } catch { fail(); }
  });
  async function request(type, label) {
    ensure(!failed && !pending && !stopping, "Receiver unavailable");
    if (label) validateLabel(label);
    try {
      return await bounded(() => new Promise((resolve, reject) => {
        pending = { type, label, resolve, reject };
        if (label) child.stdin.write((type === "frame" ? "capture" : type) + " " + label + "\n");
      }));
    } catch {
      fail();
      throw Error("Receiver request failed");
    }
  }
  async function stop() {
    stopping = true;
    if (child.stdin.writable) child.stdin.end("stop\n");
    try {
      ensure(await bounded(() => exit, 5000) === 0 && !failed && rows.at(-1)?.type === "stopped",
        "Receiver exit failed");
    } catch {
      fail();
      await bounded(() => exit, 5000);
      throw Error("Receiver shutdown failed");
    }
  }
  try {
    await request("ready");
    const initial = await request("absent", "start-off");
    ensure(!initial.connection, "Sender already present");
  } catch {
    await stop();
    throw Error("Receiver startup failed");
  }
  return {
    rows, request, stop,
    read(file) {
      ensure(/^[a-zA-Z0-9_.-]+$/.test(file), "Invalid evidence filename");
      return readFileSync(regular(join(cwd, file)));
    },
    async capture(label, previous) {
      const end = performance.now() + 15000;
      while (visible <= previous) {
        ensure(!failed && performance.now() < end, "No new visible connection");
        await delay(50);
      }
      await delay(500);
      const row = await request("frame", label);
      ensure(!row.zero && row.connection > previous, "Stale or empty capture");
      return row;
    }
  };
}
