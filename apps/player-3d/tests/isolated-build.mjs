import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { assertPrivateExecutable } from "../../../experiments/player-2d-spout/stage-guards.mjs";

const hash = file => createHash("sha256").update(readFileSync(file)).digest("hex");

export function isolatedBuild() {
  const root = join(import.meta.dirname, "../../..");
  const local = join(root, "apps/player-3d/local");
  const build = join(local, "build-isolated");
  const executable = join(build, "Stage3D.exe");
  const info = join(build, "Stage3D_Data/app.info");
  const plugin = join(build, "Stage3D_Data/Plugins/x86_64/StageSpout.dll");
  const spout = join(root, "apps/runtime-player/native/spout2/out");
  const helper = join(spout, "isolated/spout2-sender-isolated.exe");
  const compiled = join(spout, "obj-isolated/spout2-sender-isolated.exe");
  const native = join(local, "native-isolated/StageSpout.dll");
  for (const file of [helper, compiled, executable, info, plugin, native]) assert.equal(realpathSync(file), file);
  assert.match(readFileSync(info, "utf8"), /^RiggingLab\r?\nStage3D-isolated(?:\r?\n)?$/);
  assertPrivateExecutable(helper, hash(compiled));
  assertPrivateExecutable(plugin, hash(native));
  assert.equal(process.env.STAGE_TEST_CAPTURE_DIR, undefined);
  assert.equal(process.env.STAGE_TEST_FRAME_TIMES, undefined);
  return { root, local, executable, helper };
}
