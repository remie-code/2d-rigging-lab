import { spawn } from "node:child_process";
import { lstat, readFile, realpath } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { listMemoryTreeFiles, readMemoryHead } from "../memory/memory-store.mjs";
import { isRoleId } from "../mind/model-identity.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const script = fileURLToPath(new URL("ruri_worker.py", import.meta.url));
const failure = reason => ({ ok: false, reason });

// Only these two paths can be supplied by the machine-local configuration.
// It never supplies arguments, device policy, a cache location or a command line.
export async function resolveRuriPaths({
  python, modelDir, env = process.env, configPath = join(root, "vendor", "long-term-intuition", "local.json")
} = {}) {
  python ||= env.SOUL_RURI_PYTHON;
  modelDir ||= env.SOUL_RURI_MODEL;
  if (!python || !modelDir) {
    let local = {};
    try {
      local = JSON.parse((await readFile(configPath, "utf8")).replace(/^\uFEFF/, ""));
    } catch (error) {
      if (error.code !== "ENOENT") throw new Error("Invalid local Ruri configuration");
    }
    if (local === null || typeof local !== "object" || Array.isArray(local)) {
      throw new Error("Invalid local Ruri configuration");
    }
    for (const [key, value] of Object.entries(local)) {
      if (!["python", "modelDir"].includes(key) || typeof value !== "string" ||
          !isAbsolute(value) || /[\x00-\x1f"]/.test(value) || /^[\\/]{2}/.test(value) ||
          (process.platform === "win32" && !/^[A-Za-z]:[\\/]/.test(value))) {
        throw new Error("Expected absolute Ruri paths");
      }
    }
    python ||= local.python;
    modelDir ||= local.modelDir;
  }
  return { python: python || "python", modelDir: resolve(modelDir || join(root, "vendor", "ruri-v3-310m")) };
}

// One in-flight operation per worker. A timeout closes the pipe so that a late
// reply can never satisfy a later request. Child error text stays off diagnostics.
function openWorker(python, onExit) {
  const child = spawn(python, ["-B", "-u", script], {
    stdio: ["pipe", "pipe", "ignore"], windowsHide: true
  });
  let pending;
  let stopped = false;
  function stop(reason = "worker-unavailable") {
    if (stopped) return;
    stopped = true;
    pending?.(failure(reason));
    child.stdin.destroy();
    child.kill();
    onExit(reason);
  }
  child.on("error", () => stop());
  child.on("exit", () => stop());
  child.stdin.on("error", () => stop());
  child.stdout.on("error", () => stop());
  const lines = createInterface({ input: child.stdout });
  lines.on("error", () => stop());
  lines.on("line", line => {
    try {
      if (!pending) return stop();
      const reply = JSON.parse(line);
      if (typeof reply?.ok !== "boolean") return stop();
      pending(reply);
    } catch {
      stop();
    }
  });
  return {
    stop,
    request(message, timeoutMs) {
      if (stopped || pending) return Promise.resolve(failure("worker-unavailable"));
      return new Promise(done => {
        const timer = setTimeout(() => stop("worker-timeout"), timeoutMs);
        pending = reply => {
          clearTimeout(timer);
          pending = null;
          done(reply);
        };
        child.stdin.write(JSON.stringify(message) + "\n");
      });
    }
  };
}

async function location(place) {
  if (!isRoleId(place?.roleId) || !place.dir) throw new Error();
  await place.ready;
  const dir = resolve(place.dir);
  if (basename(dir) !== place.roleId || relative(dir, await realpath(dir)) !== "" ||
      !(await lstat(join(dir, ".git"))).isDirectory()) throw new Error();
  return { roleId: place.roleId, dir };
}

/**
 * One active memory place. Call refresh on enable, role change and diary commit.
 * No lookup is valid during refresh, after failure, or after close. A later
 * refresh can restart a failed process. Only counts and fixed labels are emitted.
 */
export function createDiaryIndex({
  python, modelDir, configPath,
  cacheDir = join(root, "tmp", "long-term-intuition"),
  device = "auto", onStatus, timeoutMs = 30 * 60_000,
  readHead = readMemoryHead, listFiles = listMemoryTreeFiles, startWorker = openWorker
} = {}) {
  let worker, active, workerDevice;
  let closed = false;
  let tail = Promise.resolve();
  function emit(kind, state, extra = {}) {
    try { onStatus?.({ kind, state, atMs: Date.now(), ...extra }); } catch { /* observer */ }
  }
  function serial(task) {
    const next = tail.then(task);
    tail = next.catch(() => {});
    return next;
  }
  function reportDevice(actual, started) {
    if (actual === workerDevice) return;
    workerDevice = actual;
    const degraded = actual === "cpu" && device === "auto";
    emit("worker", degraded ? "degraded" : "ready", {
      device: actual, durationMs: Date.now() - started, ...(degraded && { reason: "gpu-unavailable" })
    });
  }
  async function prepare() {
    if (worker) return { ok: true };
    const started = Date.now();
    emit("worker", "preparing");
    let paths;
    try {
      paths = await resolveRuriPaths({ python, modelDir, configPath });
    } catch {
      if (!closed) emit("worker", "failed", { reason: "model-unavailable" });
      return failure("model-unavailable");
    }
    if (closed) return failure("worker-unavailable");
    const child = startWorker(paths.python, reason => {
      if (child !== worker) return;
      active = worker = workerDevice = null;
      if (!closed) emit("worker", "failed", { reason });
    });
    worker = child;
    const result = await child.request({ op: "init", modelDir: paths.modelDir,
      cacheDir: resolve(cacheDir), device }, Math.min(120_000, timeoutMs));
    if (!result.ok) child.stop(result.reason);
    else if (worker === child) reportDevice(result.device, started);
    return result;
  }
  async function refresh(place) {
    active = null;
    if (closed) return failure("worker-unavailable");
    const started = Date.now();
    const fail = reason => {
      if (!closed) emit("index", "failed", {
        reason: ["memory-unavailable", "stale-source", "invalid-input"].includes(reason) ? reason : "index-failed",
        durationMs: Date.now() - started
      });
      return failure(reason);
    };
    emit("index", "preparing");
    try {
      if (!["cpu", "cuda", "auto"].includes(device)) return fail("invalid-input");
      const source = await location(place);
      if (closed) return fail("worker-unavailable");
      const snapshot = await readHead(source);
      if (closed) return fail("worker-unavailable");
      if (!snapshot.ok || !snapshot.head) return fail("memory-unavailable");
      const tree = await listFiles({ ...source, commit: snapshot.head });
      if (!tree.ok) return fail("memory-unavailable");
      const files = tree.files.filter(({ mode, path }) =>
        /^100(644|755)$/.test(mode) && path.endsWith(".md") && !basename(path).startsWith("_"));
      if (closed) return fail("worker-unavailable");
      const ready = await prepare();
      if (!ready.ok) return fail(ready.reason);
      const currentWorker = worker;
      if (!currentWorker) return fail("worker-unavailable");
      const result = await currentWorker.request({ op: "refresh", ...source, files }, timeoutMs);
      if (!result.ok) return fail(result.reason);
      const latest = await readHead(source);
      if (closed || currentWorker !== worker) return fail("worker-unavailable");
      if (!latest.ok || latest.head !== snapshot.head) return fail("stale-source");
      active = { ...source, head: snapshot.head };
      reportDevice(result.device, started);
      const { phase, experiences, fragments, encoded, reused, removed } = result;
      emit("index", "ready", { phase, experiences, fragments, encoded, reused, removed,
        device: result.device, durationMs: Date.now() - started,
        ...(phase === "rebuild" && { reason: "index-rebuilt" }) });
      return result;
    } catch {
      return fail("memory-unavailable");
    }
  }
  // Ranking carries revision + zero-based sentenceStart for overlap, no text.
  // A passage is addressed by the three opaque IDs only. Never accept offsets
  // from a caller as authority to select text from the current file.
  async function match(place, { venue, roleId, generation, utterances }, snapshot) {
    if (!snapshot || snapshot !== active || !worker) return failure("stale-source");
    if (roleId !== snapshot.roleId || place?.roleId !== roleId || resolve(place.dir) !== snapshot.dir ||
        !["stream", "discord"].includes(venue) || !Number.isSafeInteger(generation) || generation < 0 ||
        !Array.isArray(utterances) || utterances.length < 2 || !utterances.every(u =>
          u.roleId === roleId && u.venue === venue && u.generation === generation &&
          ["you", "viewer", "soul"].includes(u.speaker) && typeof u.text === "string" && u.text.trim())) {
      return failure("invalid-input");
    }
    const started = Date.now();
    const reply = await worker.request({
      op: "match", scope: { venue, roleId, generation }, texts: utterances.map(u => u.text)
    }, Math.min(30_000, timeoutMs));
    if (!reply.ok) {
      active = null;
      if (!closed) emit("index", "failed", { reason: "index-failed" });
      return failure(reply.reason);
    }
    if (snapshot !== active || closed) return failure("stale-source");
    reportDevice(reply.device, started);
    return reply;
  }
  async function checkCurrent(place, reference, passage) {
    if (!active || !worker || !["experienceId", "fragmentId", "revision"].every(k =>
      typeof reference?.[k] === "string" && /^[a-f0-9]{64}$/.test(reference[k]))) return false;
    try {
      const source = await location(place);
      if (source.dir !== active?.dir || source.roleId !== active?.roleId) return false;
      const { experienceId, fragmentId, revision } = reference;
      const reply = await worker.request({ op: "current", passage, reference: { experienceId, fragmentId, revision } },
        Math.min(5000, timeoutMs));
      if (!reply.ok) {
        active = null;
        if (!closed) emit("index", "failed", {
          reason: reply.reason === "stale-source" ? "stale-source" : "index-failed"
        });
        return false;
      }
      if (!reply.current) return false;
      const latest = await readHead(source);
      if (latest.ok && active && latest.head === active.head) return passage ? reply.passage : true;
      active = null;
      if (!closed) emit("index", "failed", { reason: latest.ok ? "stale-source" : "memory-unavailable" });
      return false;
    } catch {
      return false;
    }
  }
  return {
    refresh: place => serial(() => refresh(place)),
    async needsRefresh(place) {
      if (closed || !active) return true;
      try {
        const source = await location(place);
        if (source.roleId !== active?.roleId || source.dir !== active?.dir) return true;
        const latest = await readHead(source);
        return !latest.ok || !active || latest.head !== active.head;
      } catch {
        return true;
      }
    },
    match(place, input) {
      const snapshot = active;
      return snapshot ? serial(() => match(place, input, snapshot)) : Promise.resolve(failure("stale-source"));
    },
    isCurrent: (place, reference) => active ? serial(() => checkCurrent(place, reference, false)) : Promise.resolve(false),
    readPassage: (place, reference) => active ? serial(() => checkCurrent(place, reference, true)) : Promise.resolve(false),
    close() {
      if (closed) return;
      closed = true;
      active = null;
      worker?.stop();
      emit("worker", "stopped");
      emit("index", "stopped");
    }
  };
}
