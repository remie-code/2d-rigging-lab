import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { isDeepStrictEqual as same } from "node:util";
import { bounded, coverage } from "../../player-stage-phase4/verify/observe/common.mjs";
import { check, regular } from "../../player-stage-phase4/verify/runtime/guard.mjs";
import { scope } from "./guard.mjs";
import { size } from "./monitor.mjs";

export function compareFrames(before, after) {
  check(before.length === size.width * size.height * 4 && before.equals(after));
  coverage(before, size);
}

// Keep OBS out of all performance samples. The Python observer receives only trial IDs.
export function obs(slot, dir, stream) {
  const { restart } = scope(slot, dir);
  const cwd = regular(join(dir, "receiver"), true);
  const labels = restart ? ["2d"] : ["2d", "3d", "return"];
  const done = [];
  let child, lines, exited, closing, failed = false;
  async function expect(expected) {
    const line = await bounded(() => lines.next(), 60000);
    check(!failed && !line.done && same(JSON.parse(line.value), expected));
  }
  async function start() {
    check(!child && !closing);
    const path = regular(join(import.meta.dirname, "../obs/observe.py"));
    child = spawn("python.exe", ["-B", path, "--watch", basename(dirname(dir)), basename(dir), slot.slice(5)],
      { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    for (const emitter of [child, child.stdin, child.stderr, child.stdout])
      emitter.on("error", () => { failed = true; });
    child.stderr.on("data", () => { failed = true; });
    lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    exited = new Promise(resolve => child.on("close", resolve));
    await expect({ ready: true });
  }
  async function close() {
    if (!child) return;
    try {
      child.stdin.end("quit\n");
      await expect({ complete: done });
      check(await bounded(() => exited, 60000) === 0 && !failed && (await lines.next()).done && same(done, labels));
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill();
        await bounded(() => exited, 5000);
      }
    }
  }
  return {
    start, close: () => closing ??= close(),
    async capture(row) {
      const label = labels[done.length];
      check(child && !closing && label && row.connection === done.length + 1 && !row.zero);
      const before = stream.read(row.file);
      writeFileSync(join(cwd, label + ".rgba"), before, { flag: "wx" });
      child.stdin.write(label + "\n");
      await expect({ captured: label });
      const next = await stream.request("frame", "snapshot-" + label);
      check(next.connection === row.connection && !next.zero);
      const after = stream.read(next.file);
      writeFileSync(join(cwd, label + "-after.rgba"), after, { flag: "wx" });
      compareFrames(before, after);
      done.push(label);
    }
  };
}
