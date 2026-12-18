import assert from "node:assert/strict";
import test from "node:test";
import { checkPrivateRegistry, verifyFrame } from "./product-check.mjs";

test("product tests refuse ordinary or partially isolated Spout binaries", () => {
  const names = "RiggingLabPhase2SenderList\0";
  const active = "RiggingLabPhase2Active\0";
  const both = names + active;
  checkPrivateRegistry(Buffer.from(both), "isolated");
  for (const value of [names, active, both + "ActiveSenderName\0", both + "SpoutSenderNames\0"]) {
    assert.throws(() => checkPrivateRegistry(Buffer.from(value), "unsafe"), /unsafe/);
  }
});

test("product receiver checks exact straight color, alpha, order and both background blends", () => {
  const source = Buffer.from([0, 0, 0, 0, 1, 2, 3, 6, 128, 1, 2, 128, 7, 5, 254, 255]);
  const straight = Buffer.from([0, 0, 0, 0, 43, 85, 128, 6, 255, 2, 4, 128, 7, 5, 254, 255]);
  const report = verifyFrame(source, straight);
  assert.equal(report.backgrounds.black.pixels, 0);
  assert.equal(report.backgrounds.white.pixels, 0);
  for (const wrong of [source, Buffer.concat([straight.subarray(8), straight.subarray(0, 8)])]) {
    assert.throws(() => verifyFrame(source, wrong));
  }
  for (const i of [0, 7, 8, 15]) {
    const wrong = Buffer.from(straight);
    wrong[i] ^= 1;
    assert.throws(() => verifyFrame(source, wrong));
  }
});
