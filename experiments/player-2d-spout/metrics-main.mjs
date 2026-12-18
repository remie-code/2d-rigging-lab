import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { sha256 } from "../runtime-core-performance/bench/measure.mjs";
import { checkPrivateRegistry } from "./product-check.mjs";
import { checkLaunch } from "./stage-guards.mjs";
import { height, summarizeSpoutMetrics, traceSender, width } from "./metrics-frames.mjs";

const root = import.meta.dirname;
const original = join(root, "../../apps/runtime-player/native/spout2/out/isolated/spout2-sender-isolated.exe");
const watch = join(root, "native/out/watch-isolated.exe");
const snapshotWatch = join(root, "native/out/watch-snapshot-isolated.exe");
const copiedHelper = dir => join(dir, "native/spout2/out/production/spout2-sender.exe");
const now = () => performance.now();

export function validateRun(dir, slotName, config, cwd, argv, env) {
  assert.equal(dirname(dir), join(root, "out"));
  assert.match(basename(dir), /^stage-[a-zA-Z0-9_-]{6}$/);
  assert.match(slotName, /^test-[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
  assert.equal(slotName, config.slotName);
  assert.equal(config.dir, dir);
  checkLaunch(config, cwd, argv);
  assert.equal(env.APPDATA, config.appData);
  assert.equal(env.LOCALAPPDATA, config.appData);
}

export function checkBinaries(dir, read = readFileSync) {
  const hashes = {};
  for (const [key, path] of Object.entries({ original, helper: copiedHelper(dir), watch })) {
    const bytes = read(path);
    checkPrivateRegistry(bytes, path);
    hashes[key] = sha256(bytes);
  }
  assert.equal(hashes.helper, hashes.original, "Expected the isolated product helper copy");
  return hashes;
}

export function checkSnapshotWatch(read = readFileSync) {
  const bytes = read(snapshotWatch);
  checkPrivateRegistry(bytes, snapshotWatch);
  for (const marker of ["Cannot read snapshot", "Expected isolated Stage sender", "--test-markers"]) {
    assert(bytes.includes(marker + "\0"), "Expected snapshot observer identifier: " + marker);
  }
  assert.notEqual(sha256(bytes), sha256(read(watch)), "Snapshot observer must be a separate binary");
  return { file: basename(snapshotWatch), sha256: sha256(bytes) };
}

// Call only inside the dedicated Electron harness, before importing the app.
export async function startSpoutMetrics({ dir, slotName, timeoutMs = 220000, snapshot = false }) {
  assert.equal(process.type, "browser");
  assert.equal(process.cwd(), dir);
  assert.equal(realpathSync(dir), dir);
  const config = JSON.parse(readFileSync(join(dir, "stage.json"), "utf8"));
  validateRun(dir, slotName, config, process.cwd(), process.argv, process.env);
  assert(Number.isSafeInteger(timeoutMs) && timeoutMs >= 1000 && timeoutMs < 2147482647);
  const name = "RiggingLab-Stage-" + slotName;
  const hashes = checkBinaries(dir);
  assert.equal(hashes.helper, config.hashes.helper);
  assert.equal(hashes.watch, config.hashes.watch);
  assert.equal(typeof snapshot, "boolean");
  const prefix = snapshot ? "snapshot-" : "";
  const log = {
    name, hashes, timeoutMs, start: now(), utc: new Date().toISOString(),
    senders: [], writes: [], events: [], periods: [], errors: []
  };
  if (snapshot) {
    const expected = JSON.parse(readFileSync(join(dir, "snapshot-watch.json")));
    log.snapshotWatch = checkSnapshotWatch();
    assert.deepEqual(log.snapshotWatch, expected);
  }
  const observer = spawn(snapshot ? snapshotWatch : watch, [name, String(timeoutMs)], {
    cwd: dir, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], timeout: timeoutMs + 1000
  });
  let stopping = false;
  const closed = new Promise(resolve => observer.once("close", (code, signal) => {
    log.exit = { code, signal, at: now() };
    if (!stopping) log.errors.push("Watcher exited before finish");
    resolve();
  }));
  const error = err => log.errors.push(String(err));
  observer.on("error", error);
  observer.stderr.on("data", error);
  const lines = createInterface({ input: observer.stdout });
  lines.on("error", error);
  lines.on("line", line => {
    const at = now();
    try { log.events.push({ ...JSON.parse(line), at }); }
    catch (err) { error(err); }
  });
  await once(observer, "spawn");
  log.watchPid = observer.pid;
  const detach = [];
  let current;
  let finishing;

  async function finish() {
    if (current) {
      current.end = now();
      log.errors.push("Unclosed measurement period");
    }
    // Include trailing notifications for writes made just before end().
    await delay(200);
    stopping = true;
    observer.kill();
    for (const release of detach) release();
    await closed;
    log.end = now();
    writeFileSync(join(dir, prefix + "metrics-raw.json"), JSON.stringify(log), { flag: "wx" });
    const summary = summarizeSpoutMetrics(log);
    writeFileSync(join(dir, prefix + "metrics-summary.json"), JSON.stringify(summary, null, 2), { flag: "wx" });
    assert.deepEqual(log.errors, []);
    return summary;
  }

  return {
    attach(child, helperPath, args) {
      try {
        assert(!stopping);
        assert.equal(helperPath, copiedHelper(dir));
        assert.deepEqual(args, ["send", name, String(width), String(height)]);
        assert.equal(sha256(readFileSync(helperPath)), hashes.original);
        detach.push(traceSender(log, child, now));
      } catch (err) {
        child.kill();
        error(err);
        throw err;
      }
    },
    begin(label) {
      assert(!current && !finishing && typeof label === "string" && label.length > 0);
      current = { label, start: now() };
      log.periods.push(current);
    },
    end() {
      assert(current && !finishing);
      current.end = now();
      current = undefined;
    },
    finish: () => finishing ??= finish()
  };
}
