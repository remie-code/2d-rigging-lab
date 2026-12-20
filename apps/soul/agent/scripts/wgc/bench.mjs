// Serial, fixed cadence. Only one helper is alive at a time. No images on disk or stdout.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createWgcCapture } from "../../src/eyes/wgc-capture.mjs";
import { resolveWindowTarget } from "../../src/eyes/window-target.mjs";
import { fixture } from "./fixture.mjs";

const psArgs = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass"];
const metrics = fileURLToPath(new URL("./metrics.ps1", import.meta.url));

async function game() {
  const { target } = await resolveWindowTarget("SilverPalace  ");
  assert.ok(target, "SilverPalace is absent or ambiguous");
  const name = execFileSync("powershell.exe", [...psArgs, "-Command",
    `(Get-Process -Id ${target.pid}).ProcessName`], { encoding: "utf8", windowsHide: true }).trim();
  assert.equal(name, "SilverPalaceClient-Win64-Shipping");
  return target;
}

async function benchmark(target) {
  const start = performance.now();
  const helper = createWgcCapture(target);
  const capture = () => helper.capture({ maxSide: 1024, jpegQuality: 75 });
  let meter;
  try {
    const first = await capture();
    const startToFirstMs = Math.round(performance.now() - start);
    console.log("WGC", "first", startToFirstMs, "ms", first.error ?? [first.width, first.height]);
    assert.equal(first.error, undefined);
    const pid = helper.pid;
    meter = spawn("powershell.exe", [...psArgs, "-File", metrics, String(pid)],
      { windowsHide: true, stdio: ["ignore", "pipe", "inherit"] });
    const replies = createInterface({ input: meter.stdout })[Symbol.asyncIterator]();
    assert.equal((await replies.next()).value, "ready");
    const begin = performance.now();
    const times = [], failures = [];
    for (let i = 0; i < 10; i++) {
      await sleep(Math.max(0, begin + i * 500 - performance.now()));
      const before = performance.now();
      const image = await capture();
      times.push(Math.round((performance.now() - before) * 10) / 10);
      if (image.error) failures.push(image.error.kind);
      else {
        assert.equal(image.windowIdentity, target.key);
        assert.deepEqual([image.width, image.height], [1024, 576]);
      }
      assert.equal(helper.pid, pid);
    }
    const stats = JSON.parse((await replies.next()).value);
    console.log(JSON.stringify({ method: "WGC", times, failures, ...stats }));
  } finally {
    meter?.kill();
    await helper.stop();
  }
}

const silver = process.argv[2] === "--silver";
const f = silver ? undefined : await fixture();
try {
  if (f) await f.send("large");
  const target = f?.initial ?? await game();
  await benchmark(target);
} finally {
  await f?.stop();
}
