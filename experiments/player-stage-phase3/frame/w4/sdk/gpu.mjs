// Invoked by run.ps1 -Gpu after the CPU test, on an exclusive GPU slot.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

const id = process.argv[2];
assert.match(id, /^[a-f0-9]{32}$/);
const out = join(import.meta.dirname, "local", id, "out");
const fixture = join(out, "obj-isolated", "fixture.exe");
const helper = join(out, "isolated", "spout2-sender-isolated.exe");
process.env.STAGE_TEST_2D_FRAME_TIMES = join(out, "upload");
for (const executable of [fixture, helper]) {
  const binary = readFileSync(executable);
  for (const key of ["SpoutSenderNames", "ActiveSenderName", "RiggingLabPhase2SenderList", "RiggingLabPhase2Active"]) {
    assert(!binary.includes(key + "\0"));
  }
  for (const prefix of ["W4FrameList", "W4FrameActive"]) assert(binary.includes(prefix + id + "\0"));
}

const name = `RiggingLab-Stage-test-${id}-gpu-target`;
const send = ["send", name, "16", "8"];
const rgba = Buffer.alloc(16 * 8 * 4, 255);
const options = { windowsHide: true, timeout: 10000, encoding: "utf8" };
const running = new Set();
function launch(executable, args) {
  const child = spawn(executable, args, { windowsHide: true, timeout: 60000 });
  running.add(child);
  const closed = once(child, "close").then(([code]) => { running.delete(child); return code; });
  let error = "";
  child.stderr.on("data", chunk => { error += chunk; });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  return {
    write: data => child.stdin.write(data),
    async read() {
      const { value, done } = await lines.next();
      assert(!done, error || "child exited before reply");
      return value;
    },
    async crash() {
      assert.equal(args[0], "send");
      assert.equal(child.exitCode, null);
      assert(child.kill("SIGKILL"));
      assert.notEqual(await closed, 0);
    },
    async stop(expected = 0, reason = /Cannot verify Spout sender release/) {
      child.stdin.end();
      assert.equal(await closed, expected, error);
      assert((await lines.next()).done, "Unexpected additional reply");
      if (expected) {
        assert.match(error, reason);
        console.log(args[0], "refused", error.trim());
      }
      if (args[0] === "send" && !expected) {
        const trace = readFileSync(join(out, `upload.${child.pid}.sender.csv`), "utf8");
        assert.match(trace, /^qpcTicks,qpcFrequency,sequence,dropped\n[1-9]\d*,[1-9]\d*,1,0\n$/);
      }
    }
  };
}
function rejected(args, reason = /Sender name already in use/) {
  const result = spawnSync(helper, args, { ...options, input: args[0] === "send" ? rgba : undefined });
  assert.equal(result.status, 1, String(result.error ?? result.stdout));
  assert.equal(result.stdout, "");
  assert.match(result.stderr, reason);
  console.log(args[0], "refused", result.stderr.trim());
}
function inspect(state, name = send[1]) {
  const result = spawnSync(helper, ["inspect", name], options);
  assert.equal(result.status, 0, result.stderr);
  const dimensions = state === "present" ? { width: 16, height: 8, dxgiFormat: 28 } : {};
  assert.deepEqual(JSON.parse(result.stdout), { state, name, ...dimensions });
}
async function start(name = send[1]) {
  inspect("absent", name);
  const sender = launch(helper, ["send", name, "16", "8"]);
  sender.write(rgba);
  assert.deepEqual(JSON.parse(await sender.read()), { name, width: 16, height: 8 });
  inspect("present", name);
  return sender;
}
async function watch(target = name) {
  const monitor = launch(helper, ["inspect-live", target]);
  assert.deepEqual(JSON.parse(await monitor.read()),
    { state: "present", name: target, width: 16, height: 8, dxgiFormat: 28 });
  return monitor;
}
async function recover(monitor, expectedCode, reason = /Spout recovery mapping still in use/) {
  monitor.write("recover\n");
  await monitor.stop(expectedCode, reason);
}
try {
  const host = launch(fixture, ["gpu", id]);
  async function advance(expected) {
    host.write("next\n");
    assert.equal(await host.read(), expected);
    console.log(expected);
  }
  assert.equal(await host.read(), "full");
  inspect("absent");
  rejected(send, /Spout renamed or failed to register sender/);
  await advance("orphan");
  rejected(["inspect", name], /Spout sender missing from list/);
  rejected(send);
  await advance("stale");
  rejected(["inspect", name], /Missing or inaccessible Spout sender information/);
  rejected(send);
  await advance("start");
  const first = await start();
  await advance("conflict");
  rejected(send);
  await (await watch()).stop(); // EOF alone must never change registration.
  inspect("present");
  await recover(await watch(), 1);
  inspect("present");
  const normal = await watch();
  await advance("release");
  await first.stop();
  await normal.stop();
  inspect("absent");
  await advance("reacquire");
  const second = await start();
  const orphan = await watch();
  await advance("crash");
  await second.crash();
  await recover(orphan, 0);
  inspect("absent");
  await advance("recovered");
  const third = await start();
  const different = await watch();
  await advance("mismatch");
  await third.stop(1);
  await recover(different, 1, /Spout recovery cannot verify original mapping/);
  rejected(["inspect", name], /Missing or inaccessible Spout sender information/);
  await advance("reader");
  const held = `RiggingLab-Stage-test-${id}-gpu-held`;
  const fourth = await start(held);
  const reader = await watch(held);
  await advance("held");
  await fourth.crash();
  await recover(reader, 1);
  await advance("done");
  await host.stop();
  inspect("absent");
  inspect("absent", held);
  console.log("PASS GPU", name);
} finally {
  // Only processes launched above own the fresh per-run registry.
  for (const child of running) child.stdin.end();
}
