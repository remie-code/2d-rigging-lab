import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createWindowCaptureSession } from "../../src/eyes/window-capture-session.mjs";
import { createWgcCapture } from "../../src/eyes/wgc-capture.mjs";
import { fixture } from "./fixture.mjs";

const f = await fixture();
const { title, key } = f.initial;
let launches = 0, requests = 0, refreshes = 0, active;
const session = createWindowCaptureSession({
  onState({ state }) { console.log(state); },
  createCamera(target, { onEvent }) {
    assert.equal(target.pid, f.initial.pid);
    launches++;
    active = createWgcCapture(target, { onEvent(event) {
      if (event === "refresh") refreshes++;
      onEvent(event);
    } });
    const camera = active;
    return { ...camera, capture(options) { requests++; return camera.capture(options); } };
  }
});

async function waitFor(state) {
  for (let i = 0; i < 100 && session.status().state !== state; i++) await sleep(20);
  assert.equal(session.status().state, state);
}

async function inspect(image, expected, change) {
  assert.equal(image.error, undefined);
  const values = (await f.send("inspect " + image.jpegBase64)).split(" ").map(Number);
  assert.deepEqual(values.slice(0, 2), [image.width, image.height]);
  assert.ok(expected.every((value, i) => Math.abs(value - values[i + 2]) < 10),
    JSON.stringify({ expected, values, ...change, capturedAtMs: image.capturedAtMs, requestedAtMs: image.requestedAtMs }));
}

async function measure(simultaneous) {
  const script = fileURLToPath(new URL("./metrics.ps1", import.meta.url));
  const meter = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, String(active.pid)],
    { windowsHide: true, stdio: ["ignore", "pipe", "inherit"] });
  try {
    const replies = createInterface({ input: meter.stdout })[Symbol.asyncIterator]();
    assert.equal((await replies.next()).value, "ready");
    requests = refreshes = 0;
    const times = [];
    const begin = performance.now();
    for (let i = 0; i < 10; i++) {
      await sleep(Math.max(0, begin + i * 500 - performance.now()));
      const before = performance.now();
      const photo = session.capture(title, { background: true });
      if (!simultaneous) await photo;
      const [vision, ocr] = await Promise.all([photo, session.capture(title, { maxSide: 1474 })]);
      times.push(Math.round(performance.now() - before));
      if (simultaneous) assert.equal(vision.capturedAtMs, ocr.capturedAtMs);
      else assert.ok(vision.capturedAtMs <= ocr.capturedAtMs);
      assert.ok(vision.requestedAtMs <= ocr.requestedAtMs);
      assert.deepEqual([vision.width, ocr.width], [1024, 1280]);
      assert.equal(vision.windowIdentity, key);
      assert.equal(ocr.windowIdentity, key);
      await inspect(vision, [255, 0, 0]);
      await inspect(ocr, [255, 0, 0]);
    }
    assert.equal(requests, simultaneous ? 10 : 20);
    assert.equal(launches, 1);
    const metrics = JSON.parse((await replies.next()).value);
    console.log(JSON.stringify({ simultaneous, requests, refreshes, times, ...metrics }));
  } finally {
    meter.kill();
  }
}

try {
  session.setSource(1, title);
  await f.send("cover");
  assert.equal((await session.capture(title)).error?.kind, "notFound");
  assert.equal(launches, 0);
  await f.send("uncover");
  await f.send("large");
  const initial = await session.capture(title);
  assert.equal(initial.windowIdentity, key);
  await measure(false);
  await measure(true);
  // Alternate known artwork on an otherwise static surface, without a settling delay.
  let previous = initial;
  const changes = 32;
  const changesMs = [];
  for (let i = 0; i < changes; i++) {
    await f.send(i % 2 ? "red" : "green");
    const changed = await session.capture(title);
    const context = { i, previous: previous.capturedAtMs };
    await inspect(changed, i % 2 ? [255, 0, 0] : [0, 255, 0], context);
    assert.ok(changed.capturedAtMs > previous.capturedAtMs,
      JSON.stringify({ ...context, capturedAtMs: changed.capturedAtMs, requestedAtMs: changed.requestedAtMs }));
    changesMs.push(Math.round(changed.elapsedMs));
    previous = changed;
    await sleep(150);
  }
  console.log("PASS immediate color changes", { changes, changesMs });
  await f.send("minimize");
  await waitFor("minimized");
  assert.equal(initial.isCurrent(), false);
  await f.send("green");
  await f.send("restore");
  await waitFor("waiting");
  const resumed = await session.capture(title);
  await inspect(resumed, [0, 255, 0]);
  assert.equal(launches, 1);
  await f.send("replace");
  await waitFor("notFound");
  assert.equal(resumed.isCurrent(), false);
  const replaced = await session.capture(title);
  assert.notEqual(replaced.windowIdentity, key);
  await inspect(replaced, [0, 0, 255]);
  process.kill(active.pid);
  await waitFor("failed");
  assert.equal(replaced.isCurrent(), false);
  await inspect(await session.capture(title), [0, 0, 255]);
  await session.stop();
  session.setSource(2, title);
  await inspect(await session.capture(title), [0, 0, 255]);
  assert.equal(launches, 4);
  console.log("PASS shared capture, idle transitions, ambiguity, replacement, crash and reopen");
} finally {
  await session.stop();
  await f.stop();
}
