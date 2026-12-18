import assert from "node:assert/strict";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { replay } from "./playback.mjs";

export const portrait = { logicalWidth: 1080, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1920 };
const wide = { logicalWidth: 1620, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1280 };
export const centered = { coordinateSpace: "stage-frame-center-v2", zoomScale: 1, pan: { x: 0, y: 0 } };
const moved = { ...centered, pan: { x: 230, y: 90 } };

function output({ runtime, receiver, inspect, name, captureDirectory, signal, record, wait = delay }) {
  let frame = portrait;
  let sender = 0;
  const pixels = () => ({ width: frame.pixelWidth, height: frame.pixelHeight });
  async function verify(label, present) {
    const probe = await inspect();
    record("inspect", { label, probe });
    assert.deepEqual(probe, present
      ? { state: "present", name, ...pixels(), dxgiFormat: 28 }
      : { state: "absent", name });
  }
  return {
    async start(label) {
      signal.throwIfAborted();
      await verify(label + "-before", false);
      await runtime.setOutput(true);
      sender++;
      await verify(label + "-enabled", true);
    },
    async stop(label) {
      await runtime.setOutput(false);
      await verify(label, false);
      await receiver.expectAbsent(label);
    },
    async capture(label, reference = false) {
      // A pan command can be acknowledged before the next frame has reached the texture.
      await wait(250, undefined, { signal });
      await verify(label, true);
      const options = pixels();
      if (reference) options.referencePng = join(captureDirectory, `sender-${sender}.png`);
      const result = await receiver.capture(label, options);
      assert.equal(typeof result.sha256, "string");
      record("capture", { label, ...pixels(), sha256: result.sha256 });
      return result.sha256;
    },
    async widen() {
      await runtime.setFrame(wide);
      frame = wide;
      record("frame", frame);
    },
    async conflict() {
      await verify("before-conflict", false);
      const occupant = await receiver.occupy(pixels());
      try {
        await occupant.assertAlive("other-before");
        await verify("other-sender", true);
        // Deliberately bypass Stage's absence gate only for this isolated collision.
        await assert.rejects(runtime.setOutput(true), { code: "OUTPUT_CONFLICT" });
        await occupant.assertAlive("other-after");
        await verify("other-retained", true);
        record("conflict-rejected");
      } finally {
        await occupant.stop();
      }
      await verify("other-gone", false);
    }
  };
}

/** Leave the last sender active to exercise release during process shutdown. */
export async function exerciseStatic(options) {
  const { runtime, record } = options;
  const sender = output(options);
  await sender.start("portrait");
  const initial = await sender.capture("portrait", true);
  await runtime.setPreview(false);
  await runtime.setView(moved, 1);
  record("hidden-pan");
  const hidden = await sender.capture("hidden-moving");
  assert.notEqual(hidden, initial);
  await sender.stop("portrait-off");

  await sender.start("hidden");
  assert.equal(await sender.capture("hidden", true), hidden);
  await sender.stop("hidden-off");
  await runtime.setPreview(true);
  await runtime.setView(centered, 2);
  record("visible-centered");
  await sender.start("restored");
  assert.equal(await sender.capture("restored", true), initial);
  await sender.stop("restored-off");

  await sender.widen();
  await sender.conflict();
  await sender.start("wide");
  await sender.capture("wide", true);
}

export async function exerciseTracking(options) {
  const { runtime, record, closePreview, checkPreview, signal } = options;
  const sender = output(options);
  await sender.start("live");
  await replay(options, {
    async tilt() {
      await delay(1000, undefined, { signal });
      await sender.capture("tilt");
    },
    async resume() {
      await closePreview();
      record("closed-preview");
      const before = await sender.capture("hidden-live");
      await runtime.setView(moved, 1);
      assert.notEqual(await sender.capture("hidden-pan"), before);
    },
    async restore() {
      await runtime.setView(centered, 2);
      await runtime.setPreview(true);
      await checkPreview();
      record("reopened-preview");
      await sender.capture("reopened");
      await sender.stop("live-off");
      await sender.widen();
      await sender.start("loss");
    },
    async loss() {
      await delay(2300, undefined, { signal });
      await sender.capture("loss-wide");
      await sender.capture("recovery-wide");
    }
  });
}
