import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { readInput, validateInput } from "./read.mjs";

const sample = {
  modelId: "synthetic",
  frames: [
    { frameIndex: 0, deltaTimeMs: 0, parameterValues: { param_face_angle_x: 0 } },
    { frameIndex: 1, deltaTimeMs: 16.7, parameterValues: { param_face_angle_x: -3 } }
  ]
};

test("synthetic ordered frames survive JSON reading", async () => {
  assert.deepEqual(await readInput(new URL("./sample.json", import.meta.url)), sample);
});

test("rejects invalid models, order, time and values", () => {
  for (const patch of [{ modelId: " " }, { frames: [] }, { frames: [null] }]) {
    assert.throws(() => validateInput({ ...sample, ...patch }));
  }
  for (const patch of [
    { frameIndex: 1 }, { deltaTimeMs: -1 }, { deltaTimeMs: 1 }, { deltaTimeMs: NaN },
    { parameterValues: [] }, { parameterValues: { x: Infinity } }, { parameterValues: { x: "1" } }
  ]) {
    assert.throws(() => validateInput({ ...sample, frames: [{ ...sample.frames[0], ...patch }] }));
  }
});

test("local regeneration matches w0 byte for byte and refuses overwrite", {
  skip: process.env.CHECK_LOCAL_INPUTS !== "1"
}, async () => {
  const run = "check-" + randomUUID();
  const generate = () => execFileSync(process.execPath, [
    fileURLToPath(new URL("./generate.mjs", import.meta.url)), run
  ], { stdio: "pipe" });
  generate();
  assert.throws(generate, /EEXIST/);
  for (const name of ["self", "chappy"]) {
    const path = new URL("./local/" + run + "/" + name + ".json", import.meta.url);
    const baseline = new URL("./local/w0/" + name + ".json", import.meta.url);
    assert(readFileSync(path).equals(readFileSync(baseline)));
    const { frames, config, settingsId, inputId, modelId } = await readInput(path);
    const digest = data => createHash("sha256").update(JSON.stringify(data)).digest("hex");
    assert.equal(digest(config), settingsId);
    assert.equal(digest(frames), inputId);
    if (name === "self") {
      assert.equal(modelId, "self-r2242");
      assert.equal(frames.length, 5699);
      assert.deepEqual(config.trackingChanges.map(c => c.tracked ? c.frameIndex : -c.frameIndex),
        [-1252, 1800, -1935, 1992, -2094, 2152, -4067, 4081]);
      assert(frames[4955].parameterValues.param_mouth_open > 0);
    } else {
      assert.equal(modelId, "chappy-r844");
      assert.equal(frames.length, 601);
      assert(frames[113].parameterValues.param_face_angle_x > 10);
      assert(frames[305].parameterValues.param_shared_laughter > 0.99);
      assert.equal(frames[600].parameterValues.param_shared_laughter, 0);
    }
  }
});
