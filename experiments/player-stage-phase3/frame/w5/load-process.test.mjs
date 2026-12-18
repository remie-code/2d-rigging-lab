import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { startLoad } from "./load/load.mjs";

// Only the test process and a short-lived child created here may be queried.
// The collector is optional for offline analysis and must never open a GPU here.
const native = {
  skip: process.platform !== "win32" || !existsSync(join(import.meta.dirname, "load/local/load.exe")),
  timeout: 15000
};

function options(t, pid = process.pid) {
  const dir = mkdtempSync(join(tmpdir(), "stage-w5-load-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return { processes: [{ pid, role: "host-player" }], outputPath: join(dir, "load.csv"), gpu: false };
}

test("a prior measurement cannot be overwritten", async t => {
  const config = options(t);
  writeFileSync(config.outputPath, "prior");
  await assert.rejects(startLoad(config), { code: "EEXIST" });
  assert.equal(readFileSync(config.outputPath, "utf8"), "prior");
});

test("a missed startup deadline stops the CPU collector", native, async t => {
  const config = options(t);
  await assert.rejects(async () => {
    const meter = await startLoad({ ...config, startupMs: 1 });
    await meter.stop();
  }, /startup timeout/);
});

test("an interrupted target invalidates the trace even if the initial sample was valid", native, async t => {
  const child = spawn(process.execPath, ["-e", "process.stdin.resume()"], { windowsHide: true });
  const closed = once(child, "close");
  t.after(async () => { child.stdin.end(); await closed; });
  await once(child, "spawn");
  const meter = await startLoad(options(t, child.pid));
  child.stdin.end();
  await closed;
  await delay(1300);
  await assert.rejects(meter.stop(), /Incomplete PID/);
});
