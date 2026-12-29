// W3. Exercise the real RuntimeSession, isolated D3D11 player and isolated Spout registry.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { inspect, local, present, sample, start, view } from "./gpu-wait-runtime.mjs";

const root = mkdtempSync(join(local, "gpu-cases-"));
console.log(root);
const name = "RiggingLab-Stage-test-" + randomUUID();
const absent = { state: "absent", name };
const clock = () => Number(process.hrtime.bigint()) / 1e6;
const rows = path => readFileSync(path, "utf8").trim().split(/\r?\n/).slice(1).map(s => s.split(",").map(Number));
const cases = {
  one: [1000], three: [3000], five: [5000], ten: [10000], consecutive: [1500, 2],
  stop: [1800], disconnect: [1800], device: [1800], unconfirmed: [10000], restart: [0]
};

async function run(label, duration, count = 1) {
  const directory = join(root, label);
  mkdirSync(directory);
  const prefix = join(directory, "unity");
  const log = join(directory, "stage3d-output.log");
  const output = () => existsSync(log) ? readFileSync(log, "utf8") : "";
  const events = kind => output().split(/\r?\n/).filter(line => line.includes("gpuWait=" + kind));
  const failures = [];
  const runtime = await start(name, prefix, {
    STAGE_TEST_GPU_WAIT_MS: String(duration), STAGE_TEST_GPU_WAIT_COUNT: String(count),
    STAGE_TEST_GPU_WAIT_FRAME: "100", STAGE_TEST_GPU_WAIT_PHASE: label === "device" ? "device" : "shared",
    STAGE_TEST_INPUT_TRACE: "1"
  }, error => failures.push(error.message));
  const pid = runtime.pid;
  const result = { label, pid, name, failures, checks: [] };
  const check = async () => {
    const before = clock();
    await runtime.ping();
    assert.deepEqual(await inspect(name), present(name));
    result.checks.push([before, clock()]);
  };
  let seq = 0, jaw = 0, yaw = -22, revision = 0;
  const inputs = [];
  const send = () => {
    runtime.sendInput(sample(++seq, yaw, jaw));
    inputs.push([seq, clock(), yaw, jaw]);
  };
  const controls = setInterval(send, 25);
  let stopError;
  try {
    await runtime.setOutput(true);
    const started = clock();
    if (label === "restart") {
      await check();
    } else {
      // Keep drawing and updating the mouth during the delay. Return to a closed
      // mouth before recovery. QPC checks below verify when the samples were sent.
      await wait(1750);
      jaw = 0.95;
      yaw = 25;
      send();
      await runtime.setView({ ...view, pan: { x: 50, y: 0 } }, ++revision);
      await check();
      await wait(100);
      jaw = 0;
      yaw = -30;
      send();
      await runtime.setView(view, ++revision);
      const interrupt = ["stop", "disconnect", "unconfirmed"].includes(label);
      const until = () => interrupt ? events("delayed").length : label === "device" ? failures.length : events("recovered").length >= count;
      while (!until()) {
        assert(clock() - started < duration * count + 7000, "Missing wait transition " + output());
        if (!interrupt && duration >= 3000 && clock() - result.checks.at(-1)[1] > 800) await check();
        await wait(20);
      }
      if (label === "disconnect") {
        // Close only the socket of this dedicated test instance, emulating a vanished parent.
        clearInterval(controls);
        const socket = runtime.child.peer;
        const closed = once(socket, "close");
        socket.destroy();
        await closed;
      } else if (!interrupt && label !== "device") {
        await wait(300);
        await check();
      }
    }
  } finally {
    clearInterval(controls);
    result.stopStart = clock();
    try { await runtime.stop(); } catch (error) { stopError = error; }
    result.stopMs = clock() - result.stopStart;
    result.stopError = stopError?.message;
    result.exitConfirmed = runtime.exitConfirmed;
    writeFileSync(prefix + ".samples.json", JSON.stringify(inputs));
    writeFileSync(prefix + ".json", JSON.stringify(result, null, 2));
  }
  assert.equal(runtime.exitConfirmed, true);
  assert.deepEqual(await inspect(name), absent);
  if (label === "restart") {
    assert(!stopError && !output());
  } else if (label === "unconfirmed") {
    assert.equal(stopError?.code, "OUTPUT_FAILED");
    assert.match(output(), /gpuWait=release-unconfirmed .*frames=99 .*phase=shared waitMs=\d+/);
  } else if (label === "device") {
    assert.equal(stopError?.code, "OUTPUT_FAILED");
    assert.match(output(), /gpuWait=failed/);
    assert.match(output(), /getData=0x887A0005/);
  } else if (label === "stop" || label === "disconnect") {
    if (label === "stop") assert(!stopError);
    else assert.match(stopError?.message, /disconnected/);
    assert.match(output(), /gpuWait=stopped/);
  } else {
    assert(!stopError && !failures.length);
    assert.equal(events("delayed").length, count);
    assert.equal(events("recovered").length, count);
    const file = prefix + "." + pid;
    const sent = rows(file + ".sender.csv"), gpu = rows(file + ".gpu.csv");
    const tags = rows(file + ".sender.input.csv");
    assert(sent.length > 100 + count && tags.length === sent.length && gpu.length === sent.length);
    const hz = sent[0][1];
    const end = sent[99][0] * 1000 / hz, begin = end - gpu[99][1] * 1000 / hz;
    const recovered = sent[98 + count][0] * 1000 / hz;
    const during = result.checks.filter(([a, b]) => a > begin && b < end);
    const after = result.checks.filter(([a]) => a > recovered);
    const next = tags[100][1], last = inputs[next - 1];
    Object.assign(result, { begin, end, recovered, during: during.length, after: after.length,
      inFlight: tags[99][1], next, last, resumedFrames: sent.length - 99 - count });
    writeFileSync(prefix + ".json", JSON.stringify(result, null, 2));
    assert(during.length && after.length, "Need registration checks within wait and after recovery");
    assert(inputs.some(([, t, , value]) => t > begin && t < end && value > 0));
    assert(last[2] === -30 && last[3] === 0 && last[1] > end - 250);
    assert(tags.slice(100).every(([, tag]) => tag >= next && inputs[tag - 1][3] === 0));
    for (let i = 0; i < count; i++) assert(gpu[99 + i][1] * 1000 / hz >= duration - 20);
  }
  console.log("PASS", label, result.stopMs.toFixed(0), result.stopError ?? "", result.next ?? "");
}
const selected = process.argv.slice(3);
for (const label of selected.length ? selected : Object.keys(cases)) await run(label, ...cases[label]);
