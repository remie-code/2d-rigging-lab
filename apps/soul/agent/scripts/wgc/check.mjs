import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { createWgcCapture } from "../../src/eyes/wgc-capture.mjs";
import { fixture } from "./fixture.mjs";

const f = await fixture();
let camera;
try {
  const selected = f.initial;
  const wrong = createWgcCapture({ ...selected, processStartedAt: "1" });
  try { assert.equal((await wrong.capture()).error?.kind, "notFound"); }
  finally { await wrong.stop(); }

  camera = createWgcCapture(selected);
  let lastTimestamp = 0;
  async function check(label, color, width, height, maxSide, key = selected.key) {
    const result = await camera.capture({ maxSide });
    assert.equal(result.error, undefined);
    assert.equal(result.windowIdentity, key);
    assert.ok(result.capturedAtMs <= Date.now() + 16);
    assert.ok(label === "static" ? result.capturedAtMs >= lastTimestamp : result.capturedAtMs > lastTimestamp);
    lastTimestamp = result.capturedAtMs;
    assert.deepEqual([result.width, result.height], [width, height]);
    const pixels = (await f.send("inspect " + result.jpegBase64)).split(" ").map(Number);
    assert.deepEqual(pixels.slice(0, 2), [width, height]);
    const expected = [...color, 255, 255, 255];
    assert.ok(expected.every((v, i) => Math.abs(v - pixels[i + 2]) <= 10), String(pixels));
    console.log(label, pixels.join(" "), Math.round(result.elapsedMs), "ms");
  }
  const red = [255, 0, 0], green = [0, 255, 0], blue = [0, 0, 255];
  await check("initial", red, 640, 360);
  for (let i = 0; i < 2; i++) {
    await sleep(800);
    await check("static", red, 320, 180, 320);
  }
  await f.send("cover");
  await f.send("green");
  await sleep(300);
  await check("covered", green, 640, 360);
  await f.send("uncover");
  await f.send("resize");
  await sleep(300);
  await check("resize", green, 400, 300, 400);
  await f.send("minimize");
  await sleep(300);
  assert.equal((await camera.capture()).error?.kind, "minimized");
  await f.send("red");
  await f.send("restore");
  await sleep(300);
  await check("restore", red, 800, 600);
  const hwnd = await f.send("replace");
  assert.equal((await camera.capture()).error?.kind, "notFound");
  assert.equal((await camera.stop()).code, 0);
  const replacement = await f.target(hwnd);
  assert.notEqual(replacement.key, selected.key);
  camera = createWgcCapture(replacement);
  await check("replacement", blue, 640, 360, 1474, replacement.key);
  assert.equal((await camera.stop()).code, 0);
  assert.equal((await camera.capture()).error?.kind, "aborted");

  camera = createWgcCapture(replacement);
  const pending = camera.capture();
  process.kill(camera.pid);
  assert.equal((await pending).error?.kind, "failed");
  await camera.closed;
  camera = createWgcCapture(replacement, { timeoutMs: 1 });
  assert.equal((await camera.capture()).error?.kind, "timeout");
  await camera.closed;

  // Exercise the native side alone. Keep stdin open after breaking its output.
  const exe = fileURLToPath(new URL("../../native/wgc/dist/soul-wgc.exe", import.meta.url));
  const raw = spawn(exe, replacement.key.split(":"), { windowsHide: true });
  const closed = once(raw, "close");
  raw.stdin.on("error", () => {});
  const disconnected = once(raw.stdout, "close");
  raw.stdout.destroy();
  await disconnected;
  raw.stdin.write("320 75\n");
  const watchdog = setTimeout(() => raw.kill(), 4000);
  try { assert.deepEqual(await closed, [1, null]); }
  finally { clearTimeout(watchdog); }
  console.log("PASS identity, minimize, disappearance, shutdown, crash, timeout, broken stdout");
} finally {
  await camera?.stop();
  await f.stop();
}
