import assert from "node:assert/strict";
import { basename } from "node:path";
import test from "node:test";
import { isolatedTransport } from "./isolated.mjs";

const mappings = "RiggingLabPhase2SenderList\0RiggingLabPhase2Active\0";

test("isolated runs use dedicated executables and a unique sender name per run", () => {
  const read = () => Buffer.from(mappings);
  const run = isolatedTransport(".", read);
  assert.deepEqual(Object.keys(run.hashes), ["probe-sync-isolated.exe", "watch-isolated.exe"]);
  assert.match(run.namePrefix, /^RiggingLab-Phase2-[0-9a-f]{16}$/);
  assert.notEqual(run.namePrefix, isolatedTransport(".", read).namePrefix);
});

test("each isolated executable needs both private mappings and neither public mapping", () => {
  for (const file of ["probe-sync-isolated.exe", "watch-isolated.exe"]) {
    for (const bad of [
      "RiggingLabPhase2SenderList\0", "RiggingLabPhase2Active\0",
      mappings + "SpoutSenderNames\0", mappings + "ActiveSenderName\0"
    ]) {
      const read = path => Buffer.from(basename(path) === file ? bad : mappings);
      assert.throws(() => isolatedTransport(".", read), /Expected private Spout/);
    }
  }
});
