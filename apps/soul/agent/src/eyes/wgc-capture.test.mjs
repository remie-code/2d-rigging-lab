import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { createWgcCapture } from "./wgc-capture.mjs";
import { createWindowCaptureSession } from "./window-capture-session.mjs";

const target = { pid: 42, hwnd: "789", processStartedAt: "123456789123456789", title: "ignored  " };

function setup(options = {}) {
  const child = Object.assign(new EventEmitter(), {
    pid: 1234,
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    kill() { child.emit("close", null, "SIGTERM"); }
  });
  const camera = createWgcCapture(target, {
    spawnImpl(file, args, opts) {
      assert.match(file, /soul-wgc\.exe$/);
      assert.deepEqual(args, ["42", "789", "123456789123456789"]);
      assert.equal(opts.windowsHide, true);
      return child;
    },
    ...options
  });
  return { child, camera };
}

test("target and options are validated before writing a request", async () => {
  assert.throws(() => createWgcCapture({ ...target, hwnd: "123\n4" }), TypeError);
  const { child, camera } = setup();
  await assert.rejects(camera.capture({ maxSide: 8193 }), RangeError);
  await assert.rejects(camera.capture({ jpegQuality: -1 }), RangeError);
  assert.equal(child.stdin.read(), null);
  child.emit("close", 0, null);
});

test("handles split headers, binary bytes, minimized and two output sizes on one pipe", async () => {
  const { child, camera } = setup();
  const hidden = camera.capture();
  assert.equal(child.stdin.read().toString(), "1024 75\n");
  child.stdout.write("ERR minimized\n");
  assert.equal((await hidden).error.kind, "minimized");
  const data = Buffer.from([255, 216, 10, 0, 255, 217]);
  for (const maxSide of [1024, 1474]) {
    const result = camera.capture({ maxSide, jpegQuality: 80 });
    assert.equal(child.stdin.read().toString(), String(maxSide) + " 80\n");
    assert.equal((await camera.capture()).error.kind, "failed");
    child.stdout.write("OK ");
    child.stdout.write(Buffer.concat([Buffer.from("10 8 123456 6\n"), data.subarray(0, 4)]));
    child.stdout.write(data.subarray(4));
    const { elapsedMs, ...image } = await result;
    assert.ok(elapsedMs >= 0);
    assert.deepEqual(image, {
      jpegBase64: data.toString("base64"), width: 10, height: 8, capturedAtMs: 123456,
      windowIdentity: "42:789:123456789123456789"
    });
  }
  const closed = camera.stop();
  assert.equal(child.stdin.writableEnded, true);
  child.emit("close", 0, null);
  assert.deepEqual(await closed, { code: 0, signal: null });
});

for (const input of ["truncated\n", "a".repeat(97), "OK 1 1 1 33554433\n", "OK 1 1 1 4\nabcd",
  "OK 1 1 1 4\nabcde", "ERR notFound\n", "ERR failed 80070005\n"]) {
  test("fail closed on " + JSON.stringify(input.slice(0, 25)), async () => {
    const { child, camera } = setup();
    const pending = camera.capture();
    child.stdout.write(input);
    const error = (await pending).error;
    assert.equal(error.kind, input === "ERR notFound\n" ? "notFound" : "failed");
    assert.equal(child.stdin.writableEnded, true);
    assert.equal((await camera.capture()).error, error);
    child.emit("close", 0, null);
  });
}

test("cancelling a sent request retires its pipe, ignores late data and stops once", async () => {
  const { child, camera } = setup();
  const controller = new AbortController();
  const pending = camera.capture({ signal: controller.signal });
  controller.abort();
  child.stdout.write("ERR minimized\n");
  assert.equal((await pending).error.kind, "aborted");
  assert.equal(camera.stop(), camera.stop());
  assert.equal(child.stdin.writableEnded, true);
  child.emit("close", 0, null);
});

test("a stalled child is killed even if it ignores EOF", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { camera } = setup({ timeoutMs: 10 });
  const request = camera.capture();
  t.mock.timers.tick(10);
  assert.equal((await request).error.kind, "timeout");
  t.mock.timers.tick(500);
  assert.equal((await camera.closed).signal, "SIGTERM");
});

for (const event of ["spawn error", "EOF", "exit", "EPIPE"]) {
  test("settles outstanding capture on " + event, async () => {
    const { child, camera } = setup();
    const pending = camera.capture();
    if (event === "spawn error") child.emit("error", new Error("ENOENT"));
    if (event === "EOF") child.stdout.emit("end");
    if (event === "EPIPE") child.stdin.emit("error", new Error("EPIPE"));
    if (event === "exit") child.emit("close", 1, null);
    assert.equal((await pending).error.kind, "failed");
    child.emit("close", 1, null);
    assert.equal((await camera.capture()).error.kind, "failed");
  });
}

test("paired JPEGs and idle state changes can span arbitrary pipe chunks", async () => {
  const events = [];
  const { child, camera } = setup({ onEvent: e => events.push(e) });
  child.stdout.write("EVENT pau");
  child.stdout.write("sed\nEVENT resumed\n");
  const request = camera.capture({ maxSide: 1024, secondarySide: 1474 });
  assert.equal(child.stdin.read().toString(), "1024 75 1474\n");
  const first = Buffer.from([255, 216, 10, 0, 255, 217]);
  const second = Buffer.from([255, 216, 8, 255, 217]);
  child.stdout.write(Buffer.concat([Buffer.from("EVENT refresh\nOK 8 4 900 6 10 5 5\n"), first, second.subarray(0, 1)]));
  child.stdout.write(Buffer.concat([second.subarray(1), Buffer.from("EVENT resized\n")]));
  const result = await request;
  assert.equal(result.jpegBase64, first.toString("base64"));
  assert.equal(result.secondary.jpegBase64, second.toString("base64"));
  assert.equal(result.capturedAtMs, result.secondary.capturedAtMs);
  assert.equal(result.secondary.width, 10);
  child.stdout.write("EVENT lost\n");
  assert.deepEqual(events, ["paused", "resumed", "refresh", "resized", "lost"]);
  assert.equal((await camera.capture()).error.kind, "notFound");
  child.emit("close", 0, null);
});

for (const event of ["resumed", "resized"]) {
  test("later " + event + " survives a minimized reply in the same pipe chunk", async () => {
    const states = [];
    let child;
    const session = createWindowCaptureSession({
      onState: ({ state }) => states.push(state),
      resolveTarget: async () => ({ target }),
      createCamera(_, options) {
        const harness = setup(options);
        child = harness.child;
        let count = 0;
        child.stdin.on("data", () => {
          if (++count === 1) child.stdout.write("EVENT paused\nERR minimized\nEVENT " + event + "\n");
          else child.stdout.write(Buffer.concat([Buffer.from("OK 1 1 1234 4\n"), Buffer.from([255, 216, 255, 217])]));
        });
        return harness.camera;
      }
    });
    session.setSource(1, target.title);
    assert.equal((await session.capture(target.title)).error.kind, "minimized");
    assert.equal(session.status().state, "waiting");
    assert.equal((await session.capture(target.title)).isCurrent(), true);
    assert.deepEqual(states, ["waiting", "minimized", "waiting", "capturing"]);
    const closed = session.stop();
    child.emit("close", 0, null);
    await closed;
  });
}

test("observations receive 320x180 gray after one or both JPEGs, gaps leave the pipe open", async () => {
  const { child, camera } = setup();
  const gap = camera.capture({ sample: true });
  assert.equal(child.stdin.read().toString(), "S 1024 75\n");
  child.stdout.write("ERR gap\n");
  assert.equal((await gap).error.kind, "gap");
  const jpeg = Buffer.from([255, 216, 10, 0, 255, 217]);
  const gray = Buffer.alloc(320 * 180, 10);
  gray[0] = 0;
  gray[gray.length - 1] = 255;
  for (const sample of [true, false]) {
    const result = camera.capture({ sample, gray: true, secondarySide: sample ? undefined : 1474 });
    assert.equal(child.stdin.read().toString(), sample ? "S 1024 75\n" : "G 1024 75 1474\n");
    child.stdout.write(sample ? "GRAY 10 8 123456 6\n" : "GRAY 10 8 123456 6 20 16 6\n");
    child.stdout.write(jpeg);
    if (!sample) child.stdout.write(jpeg);
    child.stdout.write(gray.subarray(0, 1000));
    child.stdout.write(Buffer.concat([gray.subarray(1000), Buffer.from("EVENT refresh\n")]));
    const frame = await result;
    assert.deepEqual(frame.gray, new Uint8Array(gray));
    assert.equal(frame.jpegBase64, jpeg.toString("base64"));
    if (!sample) assert.equal(frame.secondary.jpegBase64, frame.jpegBase64);
  }
  child.emit("close", 0, null);
});

test("a missing or unrequested gray plane cannot desynchronize a later request", async () => {
  for (const sample of [true, false]) {
    const { child, camera } = setup();
    const request = camera.capture({ sample });
    child.stdout.write((sample ? "OK" : "GRAY") + " 10 8 123456 6\n");
    assert.equal((await request).error.kind, "failed");
    assert.equal(child.stdin.writableEnded, true);
    child.emit("close", 0, null);
  }
});
