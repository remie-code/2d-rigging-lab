// Reproduce unchanging windows and sample the SAME helper before and after many refreshes.
import { createInterface } from "node:readline";
import { execFileSync, spawn } from "node:child_process";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { createWgcCapture } from "../../src/eyes/wgc-capture.mjs";
import { fixture } from "./fixture.mjs";

const f = await fixture();
let refreshes = 0;
let helper;
try {
  await f.send("large");
  let reports;
  helper = createWgcCapture(f.initial, {
    onEvent(e) { if (e === "refresh") refreshes++; },
    spawnImpl(file, args, options) {
      const child = spawn(file, args, {
        ...options, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, SOUL_WGC_MEASURE_GPU: "1" }
      });
      reports = createInterface({ input: child.stderr })[Symbol.asyncIterator]();
      return child;
    }
  });
  const timestamps = new Set();
  let previous = 0, maxAgeMs = 0;
  for (let i = 1; i <= 91; i++) {
    const result = await helper.capture({ maxSide: 1024, secondarySide: 1474 });
    assert.equal(result.error, undefined);
    assert.deepEqual([result.width, result.secondary.width], [1024, 1280]);
    assert.equal(result.capturedAtMs, result.secondary.capturedAtMs);
    const age = Date.now() - result.capturedAtMs;
    // Includes pipe delivery. Allow one Windows clock tick for Date.now().
    assert.ok(age >= -16 && age <= 10016, String(age));
    assert.ok(result.capturedAtMs >= previous);
    previous = result.capturedAtMs;
    maxAgeMs = Math.max(maxAgeMs, age);
    timestamps.add(result.capturedAtMs);
    const report = await Promise.race([reports.next(), sleep(2000, null, { ref: false })]);
    assert.ok(report?.value, "Rebuild the matching WGC helper for DXGI measurements");
    const [localMiB, sharedMiB] = report.value.split(" ").map(n => Number(n) / 1048576);
    if ([1, 11, 31, 61, 91].includes(i)) {
      const script = `
        $p = Get-Process -Id ${helper.pid}
        $samples = (Get-Counter -Counter '\\GPU Process Memory(pid_${helper.pid}_*)\\Dedicated Usage').CounterSamples
        if (-not $samples) { throw 'No GPU sample' }
        [pscustomobject]@{
          dedicatedMiB = ($samples | Measure-Object -Property CookedValue -Sum).Sum / 1MB
          workingMiB = $p.WorkingSet64 / 1MB
          handles = $p.HandleCount
        } | ConvertTo-Json -Compress`;
      const stats = execFileSync("powershell.exe", ["-NoProfile", "-Command", script],
        { encoding: "utf8", windowsHide: true });
      console.log(JSON.stringify({ pid: helper.pid, frames: i, refreshes, localMiB, sharedMiB, ...JSON.parse(stats) }));
    }
    if (i < 91) await sleep(150);
  }
  assert.equal((await helper.stop()).code, 0);
  assert.throws(() => process.kill(helper.pid, 0), { code: "ESRCH" });
  assert.ok(refreshes < 10);
  assert.ok(timestamps.size > 1 && timestamps.size < 91);
  assert.ok(previous - timestamps.values().next().value >= 10000);
  console.log("PASS helper exited", { refreshes, uniqueFrameTimes: timestamps.size, maxAgeMs });
} finally {
  await helper?.stop();
  await f.stop();
}
