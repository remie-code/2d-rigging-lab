import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import { assertPrivateExecutable } from "./stage-guards.mjs";

export function occupy(port) {
  const server = createServer(socket => socket.destroy());
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(() =>
      new Promise((done, fail) => server.close(error => error ? fail(error) : done()))));
  });
}

export function frameSummary(bytes) {
  assert.equal(bytes.length, 1080 * 1920 * 4);
  let opaque = 0, partial = 0, transparent = 0, xTotal = 0;
  for (let i = 0; i < bytes.length; i += 4) {
    if (bytes[i + 3] === 255) {
      opaque++;
      xTotal += (i / 4) % 1080;
    } else if (bytes[i + 3] === 0) transparent++;
    else partial++;
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return { opaque, partial, transparent, centerX: xTotal / opaque, sha256 };
}

export async function receive(config, label, absent = false) {
  assertPrivateExecutable(config.probe, config.hashes.probe);
  const file = label + ".rgba";
  let result;
  try {
    result = await promisify(execFile)(config.probe,
      ["receive", config.name, file, absent ? "400" : "5000"],
      { cwd: config.dir, windowsHide: true, timeout: 10000 });
  } catch (error) {
    if (!absent) throw error;
    assert.equal(error.code, 1);
    assert.match(error.stderr, /Timed out waiting for a new frame from/);
    return { label, absent: true };
  }
  assert(!absent, "Unexpected sender after stop");
  const info = JSON.parse(result.stdout);
  assert.deepEqual([info.name, info.width, info.height, info.dxgiFormat], [config.name, 1080, 1920, 28]);
  return { label, ...info, ...frameSummary(readFileSync(join(config.dir, file))) };
}
