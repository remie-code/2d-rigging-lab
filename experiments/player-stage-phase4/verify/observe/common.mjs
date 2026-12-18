import { realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { analyzeFrame } from "../../../player-stage-phase3/frame/receiver/check.mjs";

const root = resolve(import.meta.dirname, "../../../../apps/runtime-player/local/Phase4/verify");
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function ensure(value, message) {
  if (!value) throw Error(message);
}

// Never propagate Playwright's navigation errors, IPC replies, config or filesystem paths.
export async function guard(step, action) {
  try { return await action(); }
  catch { throw Error("Isolated observation failed: " + step); }
}

export function scope(slot, dir) {
  ensure(typeof slot === "string" && slot.startsWith("test-") && uuid.test(slot.slice(5)), "Invalid slot");
  ensure(dirname(dirname(dir)) === root && uuid.test(basename(dirname(dir))) &&
    ["first", "restart"].includes(basename(dir)) && realpathSync.native(dir) === dir, "Invalid evidence directory");
  return { name: "RiggingLab-Stage-" + slot, restart: basename(dir) === "restart" };
}

export function direct(dir, file) {
  const path = join(dir, file);
  ensure(realpathSync.native(path) === path, "Indirect evidence path");
  return path;
}

export async function bounded(action, timeout = 10000) {
  let timer;
  try {
    return await Promise.race([action(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error("Observation timeout")), timeout);
    })]);
  } finally { clearTimeout(timer); }
}

// Inclusive visible extent, measured in pixels from each side. A zero margin
// needs visual review (the torso can intentionally cross the lower edge).
export function coverage(bytes, size) {
  const { transparent, partial, opaque, aboveAlpha } = analyzeFrame(bytes, size);
  const { width, height } = size;
  let left = width, right = width, top = height, bottom = height;
  for (let i = 0; i < bytes.length; i += 4) {
    if (!bytes[i + 3]) continue;
    const x = (i / 4) % width, y = Math.floor(i / 4 / width);
    left = Math.min(left, x);
    right = Math.min(right, width - 1 - x);
    top = Math.min(top, y);
    bottom = Math.min(bottom, height - 1 - y);
  }
  return { transparent, partial, opaque, aboveAlpha, margins: { left, right, top, bottom } };
}
