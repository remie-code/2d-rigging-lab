// Short D3D11 contention check, independent of synthetic completion delays and OBS.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { inspect, local, present, sample, start } from "./gpu-wait-runtime.mjs";

const directory = mkdtempSync(join(local, "gpu-load-"));
console.log(directory);
const runs = [];
const rows = path => readFileSync(path, "utf8").trim().split(/\r?\n/).slice(1).map(s => s.split(",").map(Number));
const now = () => Number(process.hrtime.bigint()) / 1e6;
let begin, end;
try {
  for (let index = 0; index < 2; index++) {
    const name = "RiggingLab-Stage-test-" + randomUUID();
    const prefix = join(directory, String(index));
    const runtime = await start(name, prefix);
    runs.push({ name, runtime, file: prefix + "." + runtime.pid });
    await runtime.setOutput(true);
    assert.deepEqual(await inspect(name), present(name));
  }
  begin = now();
  let seq = 0;
  while (now() - begin < 12000) {
    ++seq;
    for (const { runtime } of runs) runtime.sendInput(sample(seq, 25 * Math.sin(seq / 15), seq % 20 / 20));
    await wait(25);
  }
  end = now();
  for (const { runtime, name } of runs) {
    await runtime.ping();
    assert.deepEqual(await inspect(name), present(name));
  }
} finally {
  const stopped = await Promise.allSettled(runs.map(({ runtime }) => runtime.stop()));
  for (const result of stopped) if (result.status === "rejected") throw result.reason;
}

const results = [];
for (const { name, file } of runs) {
  assert.deepEqual(await inspect(name), { state: "absent", name });
  const sent = rows(file + ".sender.csv"), gpu = rows(file + ".gpu.csv");
  assert(sent.length && sent.length === gpu.length && sent.every(row => row[3] === 0));
  const hz = sent[0][1];
  const window = sent.filter(([t]) => begin <= t * 1000 / hz && t * 1000 / hz < end);
  assert(window.length > 1);
  const waits = window.map(([, , seq]) => gpu[seq - 1][1] * 1000 / hz).sort((a, b) => a - b);
  results.push({ name, file, begin, end, fps: window.length * 1000 / (end - begin),
    p95Ms: waits[Math.ceil(waits.length * 0.95) - 1], maxMs: waits.at(-1),
    over16ms: waits.filter(ms => ms > 16).length, over1s: waits.filter(ms => ms >= 1000).length });
}
writeFileSync(join(directory, "results.json"), JSON.stringify(results, null, 2));
console.log(results);
