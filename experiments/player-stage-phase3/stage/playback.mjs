import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

// Read only the local recordings. Never include packet contents in diagnostics.
function recording(id, from, to) {
  const file = new URL(`../../player-tracking-recorder/recordings/${id}.json`, import.meta.url);
  const frames = JSON.parse(readFileSync(file, "utf8")).frames.filter(row => row.ms >= from && row.ms < to);
  assert(frames.length > 0 && frames.length <= 600);
  return frames.map(({ ms, raw }) => ({ ms, text: Buffer.from(raw, "base64").toString("utf8") }));
}

export async function replay({ tracking, signal, record }, during = {}) {
  async function section(label, id, from, to, action) {
    const frames = recording(id, from, to);
    const start = performance.now();
    const changes = [];
    let worstLateMs = 0;
    const feed = async () => {
      for (const frame of frames) {
        signal.throwIfAborted();
        const due = start + frame.ms - frames[0].ms;
        const wait = due - performance.now();
        if (wait > 0) await delay(wait, undefined, { signal });
        worstLateMs = Math.max(worstLateMs, performance.now() - due);
        tracking.observe(frame.text);
        const state = tracking.getStatus().tracking;
        if (state !== changes.at(-1)) {
          changes.push(state);
          record("tracking", { label, state, recordingMs: frame.ms });
        }
      }
    };
    record("play", { label, id, from, to, count: frames.length });
    // feed observes its first packet synchronously, before calibration starts.
    await Promise.all([feed(), action?.()]);
    record("played", { label, changes, worstLateMs });
    return changes;
  }

  await section("front", 1, 1000, 2150, async () => {
    assert.equal((await tracking.lookForward()).result, "ok");
    const { valid, revision } = tracking.getStatus();
    assert(valid && revision > 0);
    record("calibrated", { revision });
  });
  await section("tilt", 2, 0, 3400, during.tilt);
  tracking.reset();
  assert.equal(tracking.getStatus().tracking, "offline");
  record("gap");
  await delay(1000, undefined, { signal });
  assert.deepEqual(await section("resume", 2, 3400, 8000, during.resume), ["tracked"]);
  assert(tracking.getStatus().valid);
  await during.restore?.();
  const changes = await section("loss", 4, 0, 7000, during.loss);
  assert.deepEqual(changes, ["tracked", "untracked", "tracked", "untracked", "tracked"]);
}
