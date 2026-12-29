// Hidden sender for a separate, isolated OBS or GPU load observation.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { inspect, local, present, sample, start, view } from "./gpu-wait-runtime.mjs";

const [, , , name, seconds = "20", delay = "5000", frame = "300"] = process.argv;
for (const [value, min, max] of [[seconds, 1, 300], [delay, 0, 30000], [frame, 2, 18000]])
  assert(/^\d+$/.test(value) && +value >= min && +value <= max);
const directory = mkdtempSync(join(local, "gpu-session-"));
console.log(directory);
const runtime = await start(name, join(directory, "session"), {
  STAGE_TEST_GPU_WAIT_PHASE: "shared", STAGE_TEST_GPU_WAIT_MS: delay, STAGE_TEST_GPU_WAIT_FRAME: frame,
  STAGE_TEST_INPUT_TRACE: "1"
});
try {
  await runtime.setOutput(true);
  assert.deepEqual(await inspect(name), present(name));
  console.log("READY", name, runtime.pid, new Date().toISOString());
  const origin = performance.now();
  let seq = 0;
  while (performance.now() - origin < +seconds * 1000) {
    const t = (performance.now() - origin) / 1000;
    runtime.sendInput(sample(++seq, 32 * Math.sin(t * 3), 0.5 + 0.48 * Math.sin(t * 8)));
    if (seq % 3 === 0) await runtime.setView({ ...view, pan: { x: 210 * Math.sin(t * 2), y: 0 } }, seq);
    await wait(24);
  }
  await runtime.ping();
} finally {
  await runtime.stop();
  assert.deepEqual(await inspect(name), { state: "absent", name });
  console.log("STOPPED", name, new Date().toISOString());
}
