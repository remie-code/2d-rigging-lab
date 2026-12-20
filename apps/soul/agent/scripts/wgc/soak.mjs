// Controlled window only. Measure the live venue path up to JPEG delivery, without
// sending images to OCR, a model or a service. Leave the desktop session unlocked.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createVenueWindowCapture } from "../../src/cockpit/venue/window-capture.mjs";
import { createWgcCapture } from "../../src/eyes/wgc-capture.mjs";
import { fixture } from "./fixture.mjs";

const seconds = Number(process.argv[2] ?? 900);
assert.ok(Number.isInteger(seconds) && seconds >= 10 && seconds % 10 === 0);
const f = await fixture();
const { title, key } = f.initial;
let sample, meter, camera, phase;
const dxgi = [];
const venue = createVenueWindowCapture({
  historyOptions: {
    // Drive the actual history callback at known offsets relative to the paint.
    setIntervalImpl(callback, ms) { assert.equal(ms, 500); sample = callback; },
    clearIntervalImpl() {}
  },
  cameraOptions: {
    createCamera(target, { onEvent }) {
      assert.equal(target.key, key);
      assert.equal(camera, undefined, "unexpected helper restart");
      camera = createWgcCapture(target, {
        onEvent(event) {
          if (event === "refresh" && phase) phase.refreshes++;
          onEvent(event);
        },
        spawnImpl(file, args, options) {
          const child = spawn(file, args, {
            ...options, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, SOUL_WGC_MEASURE_GPU: "1" }
          });
          createInterface({ input: child.stderr }).on("line", line => {
            dxgi.push(line.split(" ").map(value => Number(value) / 1048576));
          });
          return child;
        }
      });
      return { ...camera, async capture(options) {
        const current = phase;
        const result = await camera.capture(options);
        if (current) {
          current.requests++;
          if (result.error) current.errors++;
          else {
            current.timestamps.add(result.capturedAtMs);
            current.maxAgeMs = Math.max(current.maxAgeMs, Date.now() - result.capturedAtMs);
          }
        }
        return result;
      } };
    }
  }
});

function latency(values) {
  values.sort((a, b) => a - b);
  return { n: values.length, p50: values[Math.ceil(values.length * .5) - 1],
    p95: values[Math.ceil(values.length * .95) - 1], max: values.at(-1) };
}

try {
  await f.send("large");
  const history = venue.visionHistory;
  history.setSource({ connection: "fixture" }, title, { frameCount: 3, intervalMs: 500 });
  assert.equal((await history.capture(title)).windowIdentity, key);
  const script = fileURLToPath(new URL("./metrics.ps1", import.meta.url));
  meter = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script,
    String(camera.pid), "5", String(seconds / 5)], { windowsHide: true, stdio: ["ignore", "pipe", "inherit"] });
  const replies = createInterface({ input: meter.stdout })[Symbol.asyncIterator]();
  assert.equal((await replies.next()).value, "ready");
  const begin = performance.now();
  console.log(JSON.stringify({ start: new Date(), seconds, pid: camera.pid }));
  for (const moving of [false, true]) {
    phase = { moving, requests: 0, errors: 0, refreshes: 0, timestamps: new Set(), maxAgeMs: 0 };
    const fires = [], ocr = [], frames = [0, 0, 0, 0];
    let previous = 0, maxLagMs = 0;
    for (let i = 0; i < seconds; i++) {
      const deadline = begin + (moving ? seconds + i : i) * 500;
      await sleep(Math.max(0, deadline - performance.now()));
      if (moving) await f.send(i % 2 ? "red" : "green");
      const start = performance.now();
      maxLagMs = Math.max(maxLagMs, Math.round(start - deadline));
      sample();
      const requests = [];
      if (i % 2 === 0) requests.push(venue.captureForOcr(title, { maxSide: 1474 }).then(result => {
        ocr.push(Math.round(performance.now() - start));
        assert.equal(result.width, 1280);
        assert.equal(result.windowIdentity, key);
        return result;
      }));
      // Offset by half a second so speech also sees the opposite colour.
      if (i % 10 === 1) requests.push(history.capture(title).then(result => {
        fires.push(Math.round(performance.now() - start));
        assert.equal(result.width, 1024);
        assert.ok(result.isCurrent());
        assert.equal(new Set(result.frames.map(frame => frame.capturedAtMs)).size, result.frames.length);
        frames[result.frames.length]++;
        return result;
      }));
      for (const result of await Promise.all(requests)) {
        const values = (await f.send("inspect " + result.jpegBase64)).split(" ").map(Number);
        const channel = moving && !(i % 2) ? 3 : 2;
        assert.ok(values[channel] > 245, JSON.stringify({ i, moving, values, previous, time: result.capturedAtMs }));
        if (moving) assert.ok(result.capturedAtMs > previous);
        previous = result.capturedAtMs;
      }
    }
    await sleep(Math.max(0, begin + (moving ? 2 : 1) * seconds * 500 - performance.now()));
    console.log(JSON.stringify({ end: new Date(), ...phase, timestamps: phase.timestamps.size, maxLagMs,
      fireMs: latency(fires), ocrMs: latency(ocr), frames, lastDxgiMiB: dxgi.at(-1) }));
    assert.equal(phase.errors, 0);
    assert.equal(phase.requests, seconds);
    phase = null;
  }
  console.log((await replies.next()).value);
  assert.ok(dxgi.length >= 2 * seconds);
  const maxDxgiMiB = [0, 1].map(index => Math.max(...dxgi.map(pair => pair[index])));
  await history.stop();
  assert.equal((await camera.closed).code, 0);
  assert.throws(() => process.kill(camera.pid, 0), { code: "ESRCH" });
  console.log(JSON.stringify({ stopped: new Date(), pid: camera.pid, firstDxgiMiB: dxgi[0], maxDxgiMiB }));
} finally {
  meter?.kill();
  await venue.visionHistory.stop();
  await f.stop();
}
