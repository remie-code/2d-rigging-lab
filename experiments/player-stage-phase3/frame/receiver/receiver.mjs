import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { Worker } from "node:worker_threads";
import { assertPrivateExecutable } from "../../../player-2d-spout/stage-guards.mjs";
import {
  markerFrame, validateLabel,
  validateProbe, validateSender, validateSize, verifyMarker
} from "./check.mjs";

const root = import.meta.dirname;
const local = join(root, "local");
const probe = join(root, "../../../player-2d-spout/native/out/probe-sync-isolated.exe");
const isolatedHelper = join(root, "../../../../apps/runtime-player/native/spout2/out/isolated/spout2-sender-isolated.exe");
const helperHashes = {
  w2: "d188e0ad00bb08f508472a304a167b6a45bdfa90ccff025a8bc3ad940670da99",
  w3: "255b6f41410e3dbbfbd9f35a78c831d85a18df9ffd6b2a8b435d5e0ca2e2c3c7",
  w4: "9f8b25ad74b22522a34a2b8bf5f06d04397892f8d83c91de649346974dc5ba00",
  w4b: "7091297cdd3be3242d48d7281b419219a05efe074324e60a677ae6b57c1ff3e4",
  w4c: "c694766252aab1a24a2825777a9f2d275f5e05eb64521b653ce640a2b93b3c3b"
};

function packagedHelper(path, generation) {
  assert(["w4", "w4b", "w4c"].includes(generation), "Unexpected packaged helper generation");
  const build = basename(resolve(path, "../../../.."));
  assert.match(build, /^player-[A-Za-z0-9]{6}$/);
  assert.equal(path, join(root, "../../stage/local", build, "win-unpacked/resources/spout2/spout2-sender.exe"));
  assert.equal(realpathSync(path), path);
  return path;
}

function newDirectory(path) {
  mkdirSync(local, { recursive: true });
  assert.equal(realpathSync(local), local);
  if (path === undefined) return mkdtempSync(join(local, "run-"));
  assert(isAbsolute(path) && dirname(resolve(path)) === local);
  mkdirSync(path);
  return path;
}

export function createReceiver({ name, outputDirectory, generation = "w2", helperPath }) {
  validateSender(name);
  assert(Object.hasOwn(helperHashes, generation), "Unknown helper generation");
  const helper = helperPath === undefined ? isolatedHelper : packagedHelper(helperPath, generation);
  const hashes = {
    probe: "261a127a32250d93a2a3e880ba9d735120da62a258b766653a74f75906a88710",
    helper: helperHashes[generation]
  };
  assertPrivateExecutable(probe, hashes.probe);
  assertPrivateExecutable(helper, hashes.helper);
  const directory = newDirectory(outputDirectory);
  const options = { cwd: directory, windowsHide: true };
  const seen = new Set();
  const records = [];
  const record = row => {
    records.push(row);
    writeFileSync(join(directory, "receiver.json"), JSON.stringify({ name, hashes, records }, null, 2));
    return row;
  };

  async function inspectAbsent() {
    if (helperPath !== undefined) packagedHelper(helperPath, generation);
    assertPrivateExecutable(helper, hashes.helper);
    const { stdout, stderr } = await promisify(execFile)(helper, ["inspect", name], { ...options, timeout: 5000 });
    assert.equal(stderr.trim(), "");
    assert.deepEqual(JSON.parse(stdout), { state: "absent", name });
  }

  async function receive(label, size) {
    validateLabel(label);
    const key = label.toLowerCase();
    assert(!seen.has(key), "Duplicate receiver label");
    seen.add(key);
    assertPrivateExecutable(probe, hashes.probe);
    const file = "shot-" + label + ".rgba";
    const args = ["receive", name, file, size ? "5000" : "400"];
    let result;
    try {
      result = await promisify(execFile)(probe, args, { ...options, timeout: 10000 });
    } catch (error) {
      if (size || error.code !== 1 || error.killed ||
          error.stderr?.trim() !== "Timed out waiting for a new frame from " + name) throw error;
      return;
    }
    assert(size, "Unexpected frame while stopped");
    assert.equal(result.stderr.trim(), "");
    const metadata = JSON.parse(result.stdout);
    validateProbe(metadata, { name, width: size.width, height: size.height });
    return { metadata, file: join(directory, file) };
  }

  async function expectAbsent(label) {
    // A receiver timeout by itself cannot distinguish a frozen texture from a clean stop.
    await inspectAbsent();
    await receive(label, null);
    await inspectAbsent();
    return record({ label, absent: true });
  }

  async function capture(label, { width, height, referencePng }) {
    const size = { width, height };
    validateSize(size);
    if (referencePng !== undefined) assert(isAbsolute(referencePng));
    const { metadata, file } = await receive(label, size);
    // PNG decoding and compression must not block the Stage input or heartbeat.
    const stats = await new Promise((resolve, reject) => {
      const worker = new Worker(new URL("./capture-worker.mjs", import.meta.url), {
        workerData: { file, size, referencePng }, execArgv: []
      });
      let result;
      worker.once("message", value => { result = value; });
      worker.once("error", reject);
      worker.once("exit", code => {
        if (code || !result) reject(new Error("Frame verification exited without a result"));
        else resolve(result);
      });
    });
    return record({ label, metadata, ...stats });
  }

  async function occupy({ width, height }) {
    const size = { width, height };
    validateSize(size);
    await inspectAbsent();
    const child = spawn(helper, ["send", name, String(width), String(height)], options);
    const lines = createInterface({ input: child.stdout });
    let detail = "", closed = false, sequence = 1;
    const note = error => { detail += String(error); };
    child.on("error", note);
    child.stdin.on("error", note);
    child.stderr.on("data", note);
    const exit = new Promise(resolve => child.once("close", (code, signal) => {
      closed = true;
      resolve({ code, signal });
    }));
    let stopping;
    function stop() {
      return stopping ??= (async () => {
        child.stdin.end();
        const kill = setTimeout(() => child.kill(), 3000);
        const result = await exit.finally(() => clearTimeout(kill));
        lines.close();
        assert.equal(result.code, 0, detail || String(result.signal));
        assert.equal(detail, "");
        await inspectAbsent();
        return record({ occupant: "released", pid: child.pid });
      })();
    }

    async function assertAlive(label) {
      assert(!closed && !stopping, "Occupant stopped unexpectedly");
      const marker = markerFrame(size, ++sequence);
      // Some drivers only signal a new frame after the receiver connects.
      const send = () => {
        if (child.stdin.writable && !child.stdin.writableNeedDrain) child.stdin.write(marker);
      };
      send();
      const timer = setInterval(send, 50);
      try {
        const { metadata, file } = await receive(label, size);
        const stats = verifyMarker(readFileSync(file), size, sequence);
        assert(!closed && !detail, detail || "Occupant exited");
        return record({ label, metadata, pid: child.pid, ...stats });
      } finally {
        clearInterval(timer);
      }
    }

    let deadline;
    try {
      const ready = Promise.race([
        once(lines, "line"), exit.then(() => { throw new Error(detail || "Occupant exited before ready"); }),
        new Promise((_, reject) => {
          deadline = setTimeout(() => reject(new Error("Occupant startup timeout")), 10000);
        })
      ]);
      child.stdin.write(markerFrame(size, sequence));
      const [line] = await ready;
      assert.deepEqual(JSON.parse(line), { name, width, height });
      record({ occupant: "ready", pid: child.pid, width, height });
      return { assertAlive, stop };
    } catch (error) {
      await stop();
      throw error;
    } finally {
      clearTimeout(deadline);
    }
  }

  return { directory, capture, expectAbsent, occupy };
}
