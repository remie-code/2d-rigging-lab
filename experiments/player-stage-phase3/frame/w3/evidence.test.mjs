import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { digest, encodePng } from "../receiver/check.mjs";
import { browserPixels, imageDifference, verifyImages } from "./evidence.mjs";

const size = { width: 3, height: 1 };
const model = Buffer.from([0, 0, 0, 0, 60, 130, 255, 125, 20, 50, 240, 255]);

test("the hidden page allows no nontransparent pixel even at the bottom right", () => {
  const clear = Buffer.alloc(12);
  assert.equal(browserPixels(encodePng(clear, size), size, true).transparent, 3);
  clear[11] = 1;
  assert.throws(() => browserPixels(encodePng(clear, size), size, true), /visible pixels/);
  assert.throws(() => browserPixels(encodePng(clear, size), size, false), /alpha coverage/);
  assert.equal(browserPixels(encodePng(model, size), size, false).partial, 1);
});

test("matching ignores colour under zero alpha and detects a stale subject despite large margins", () => {
  const a = Buffer.alloc(65536);
  model.copy(a);
  const b = Buffer.from(a);
  b[0] = 100;
  assert.equal(imageDifference(a, b), 0);
  b[11] = 0;
  assert(imageDifference(a, b) > 0.05);
  assert.throws(() => imageDifference(Buffer.alloc(4), Buffer.alloc(4)), /visible subject/);
});

test("the complete replay fails on an old 2D frame during 3D or a stale 3D frame after return", t => {
  const directory = mkdtempSync(join(tmpdir(), "browser-evidence-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const name = "RiggingLab-Stage-test-00000000-0000-4000-8000-000000000000";
  const unity = Buffer.from(model);
  unity[8] = 255;
  unity[10] = 0;
  const save = (file, bytes) => writeFileSync(join(directory, file), bytes);
  for (const label of ["before", "returned"]) save("browser-" + label + ".png", encodePng(model, size));
  for (const label of ["switch", "new", "reload", "reconnect"]) {
    save("browser-" + label + ".png", encodePng(Buffer.alloc(12), size));
  }
  const shot = (label, bytes) => {
    save("shot-" + label + ".rgba", bytes);
    return { label, metadata: { ...size, name, dxgiFormat: 28, frame: 0 }, sha256: digest(bytes) };
  };
  const writeSequence = (during, after) => save("receiver.json", JSON.stringify({
    name, records: [
      { label: "initial-off", absent: true }, shot("before", model), shot("unity", during),
      shot("returned", after), { label: "final-off", absent: true }
    ]
  }));
  writeSequence(unity, model);
  assert.equal(verifyImages(directory, name, size).differences.returned.twoD, 0);
  writeSequence(model, model);
  assert.throws(() => verifyImages(directory, name, size), /Browser must match/);
  writeSequence(unity, unity);
  assert.throws(() => verifyImages(directory, name, size), /Browser must match/);
});
