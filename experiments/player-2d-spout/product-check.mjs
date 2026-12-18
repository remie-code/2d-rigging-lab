import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { sha256 } from "../runtime-core-performance/bench/measure.mjs";
import { analyze, compare, composite, saveImages } from "./pixels.mjs";

export function checkPrivateRegistry(bytes, path) {
  for (const name of ["SpoutSenderNames", "ActiveSenderName"]) assert(!bytes.includes(name + "\0"), path);
  for (const name of ["RiggingLabPhase2SenderList", "RiggingLabPhase2Active"]) assert(bytes.includes(name + "\0"), path);
}

export function isolatedRun(prefix) {
  const root = import.meta.dirname;
  const helper = join(root, "../../apps/runtime-player/native/spout2/out/isolated/spout2-sender-isolated.exe");
  const probe = join(root, "native/out/probe-sync-isolated.exe");
  const watch = join(root, "native/out/watch-isolated.exe");
  const hashes = {};
  for (const [key, path] of Object.entries({ helper, probe, watch })) {
    const bytes = readFileSync(path);
    checkPrivateRegistry(bytes, path);
    hashes[key] = sha256(bytes);
  }
  const slotName = "test-" + randomUUID();
  mkdirSync(join(root, "out"), { recursive: true });
  const dir = mkdtempSync(join(root, "out", prefix + "-"));
  console.log("Run directory", dir);
  return { helper, probe, watch, hashes, slotName, name: "RiggingLab-Stage-" + slotName, dir };
}

// Compare the independent receiver's straight RGBA against premultiplied
// reference pixels, including fully transparent RGB and both background colors.
export function verifyFrame(reference, received) {
  const straight = compare(composite(reference, "transparent"), received);
  assert.equal(straight.pixels, 0, JSON.stringify(straight));
  const backgrounds = {};
  for (const bg of ["black", "white"]) {
    const blended = Buffer.alloc(received.length);
    for (let i = 0; i < received.length; i += 4) {
      const alpha = received[i + 3];
      for (let c = 0; c < 3; ++c) {
        blended[i + c] = Math.round(received[i + c] * alpha / 255 + (bg === "white" ? 255 - alpha : 0));
      }
      blended[i + 3] = 255;
    }
    backgrounds[bg] = compare(composite(reference, bg), blended);
    assert.equal(backgrounds[bg].pixels, 0, JSON.stringify(backgrounds[bg]));
  }
  return { straight, backgrounds, sha256: sha256(received) };
}

export function verifyModel(dir, reference, received) {
  const dimensions = { width: 1080, height: 1920 };
  const alpha = analyze(reference, dimensions);
  assert(alpha.transparent && alpha.opaque && alpha.hairPartial && !alpha.invalidPremultiplied);
  const check = verifyFrame(reference, received);
  saveImages(dir, "verified", reference, dimensions);
  return { alpha, ...check };
}
