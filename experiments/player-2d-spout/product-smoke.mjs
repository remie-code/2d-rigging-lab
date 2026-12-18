import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { isolatedRun, verifyFrame, verifyModel } from "./product-check.mjs";
import { composite } from "./pixels.mjs";

const { dir, name, helper, probe, watch, hashes } = isolatedRun("product-smoke");
const options = { cwd: dir, windowsHide: true, timeout: 15000 };
const processes = new Set();
const report = { name, hashes, failures: [], runs: [], watch: [] };
// Two full markers on an odd-width texture. Include binary stdin control bytes.
const pixels = Buffer.from(Array.from({ length: 6 }, () => [
  0, 0, 0, 0, 13, 10, 26, 64, 128, 1, 2, 128,
  7, 5, 254, 255, 0, 1, 0, 1, 4, 254, 3, 254
]).flat());
const width = 9, height = 4;
const other = Buffer.from(pixels);
other[3] = 255;
other[other.length - 1] = 255;

function command(executable, args) {
  const child = spawn(executable, args, options);
  processes.add(child);
  let errors = "";
  child.stderr.on("data", chunk => { errors += chunk });
  child.stdin.on("error", () => {}); // A failed helper is checked via exit and stderr.
  const done = once(child, "close").then(([code, signal]) => {
    processes.delete(child);
    return { code, signal, errors };
  });
  return { child, done };
}

function rejectFrame(input, pattern, w = width) {
  const result = spawnSync(helper, ["send", name, String(w), String(height)], { ...options, input });
  assert.equal(result.status, 1, String(result.error));
  assert.equal(result.stdout.length, 0);
  assert.match(result.stderr.toString(), pattern);
  report.failures.push(result.stderr.toString().trim());
}

async function testSender(reference, stop, w = width, h = height) {
  const stride = w * 4;
  const bottomUp = Buffer.alloc(reference.length);
  for (let y = 0; y < h; ++y) reference.copy(bottomUp, (h - 1 - y) * stride, y * stride, (y + 1) * stride);
  const { child, done } = command(helper, ["send", name, String(w), String(h)]);
  const lines = createInterface({ input: child.stdout });
  const output = [];
  lines.on("line", line => output.push(line));
  const ready = Promise.race([once(lines, "line"), done]);
  child.stdin.write(bottomUp);
  const first = await ready;
  assert(Array.isArray(first), first.errors);
  assert.deepEqual(JSON.parse(first[0]), { name, width: w, height: h });
  const file = stop + ".rgba";
  if (stop === "eof") rejectFrame(bottomUp, /already in use/);
  const reader = command(probe, ["receive", name, file, "5000"]);
  let metadata = "";
  reader.child.stdout.on("data", chunk => { metadata += chunk });
  const timer = setInterval(() => {
    if (child.stdin.writable && !child.stdin.writableNeedDrain) child.stdin.write(bottomUp);
  }, 50);
  const read = await reader.done.finally(() => clearInterval(timer));
  assert.equal(read.code, 0, read.errors);
  const info = JSON.parse(metadata);
  assert.deepEqual([info.name, info.width, info.height, info.dxgiFormat], [name, w, h, 28]);
  const received = readFileSync(join(dir, file));
  const check = stop === "model" ? verifyModel(dir, reference, received) : verifyFrame(reference, received);
  if (stop === "kill") assert(child.kill());
  else child.stdin.end(stop === "truncated" ? bottomUp.subarray(0, 1) : undefined);
  const exit = await done;
  assert.equal(output.length, 1);
  if (stop === "kill") assert(exit.signal || exit.code !== 0);
  else if (stop === "truncated") {
    assert.equal(exit.code, 1);
    assert.match(exit.errors, /Incomplete/);
  } else assert.equal(exit.code, 0, exit.errors);
  report.runs.push({ stop, pid: child.pid, reader: reader.child.pid, info, check, exit });
}

try {
  rejectFrame(Buffer.alloc(0), /No complete/);
  rejectFrame(pixels.subarray(0, 4), /Incomplete/);
  rejectFrame(pixels, /Invalid dimension/, 0);
  const observer = command(watch, [name, "7000"]);
  report.observer = observer.child.pid;
  createInterface({ input: observer.child.stdout }).on("line", line => report.watch.push(JSON.parse(line)));
  const stops = ["eof", "kill", "truncated", "restart"];
  for (const [i, stop] of stops.entries()) {
    const reference = i % 2 ? other : pixels;
    await testSender(reference, stop);
    await delay(250);
    const expected = composite(reference, "transparent");
    assert(report.watch.some(row => row.connection === i + 1 && row.name === name &&
      row.head === expected.subarray(0, 32).toString("hex") && row.tail === expected.subarray(-32).toString("hex")),
      "Missing receiver marker for " + stop);
  }
  const result = await observer.done;
  assert.equal(result.code, 0, result.errors);
  if (process.argv[2]) await testSender(readFileSync(process.argv[2]), "model", 1080, 1920);
  report.passed = true;
  console.log("Passed", report.runs.map(run => run.stop), report.failures);
} finally {
  for (const child of processes) child.kill();
  writeFileSync(join(dir, "report.json"), JSON.stringify(report, null, 2));
}
