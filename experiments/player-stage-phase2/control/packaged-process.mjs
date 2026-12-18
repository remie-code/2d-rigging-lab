// Drive the original packaged main entry without repacking it. The build ID,
// executable and entry point are deliberately pinned to the isolated Wave 4 copy.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFile, realpath, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const local = join(import.meta.dirname, "local");
const unpacked = join(local, "wave4-58bb5f9e/win-unpacked");
const exe = join(unpacked, "Runtime Player.exe");
const archive = join(unpacked, "resources/app.asar");
const sha = data => createHash("sha256").update(data).digest("hex");

export async function verifyBuild() {
  for (const file of [exe, archive]) assert.equal(await realpath(file), file);
  const entry = await readFile(resolve(import.meta.dirname, "../../../apps/runtime-player/out/main/main.js"));
  assert.equal(sha(entry), "58bb5f9e14c3224576d06deebcb276b61bdaf4684550806300a81cfbc9336d53");
  const asar = await readFile(archive);
  const exeSha256 = sha(await readFile(exe));
  const archiveSha256 = sha(asar);
  assert.equal(exeSha256, "1683afe7f1a76c5004a6bde70b8e37c5343211f78a7e7b2c5db09bdbf6af6730");
  assert.equal(archiveSha256, "54abf9557f0544db0cf67c572e1791fb2a523724342015d2a2d5952985525b37");
  assert(asar.includes(entry), "The packaged main must match the inspected development build");
  const lines = entry.toString().split(/\r?\n/);
  const lineNumber = lines.indexOf("startRuntimePlayerMain();");
  assert(lineNumber > 0 && lineNumber === lines.lastIndexOf("startRuntimePlayerMain();"));
  return { exe, lineNumber, entrySha256: sha(entry), archiveSha256, exeSha256 };
}

export async function until(check, description, ms = 12000) {
  const end = Date.now() + ms;
  do {
    const value = await check();
    if (value) return value;
    await delay(40);
  } while (Date.now() < end);
  throw new Error("Timed out waiting for " + description);
}

function inspector(socket) {
  let id = 0;
  const pending = new Map();
  const scripts = new Map();
  const pauses = [];
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) pending.get(message.id)?.(message);
    if (message.method === "Debugger.scriptParsed") scripts.set(message.params.scriptId, message.params.url);
    if (message.method === "Debugger.paused") pauses.push(message.params);
  });
  async function send(method, params = {}) {
    const request = ++id;
    const { error, result } = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Timed out waiting for " + method)), 12000);
      pending.set(request, response => { clearTimeout(timer); resolve(response); });
      socket.send(JSON.stringify({ id: request, method, params }));
    }).finally(() => pending.delete(request));
    if (error) throw new Error(method + ": " + error.message);
    if (result.exceptionDetails) throw new Error(result.result.description ?? result.exceptionDetails.text);
    return result;
  }
  return {
    send, scripts,
    pause: () => until(() => pauses.shift(), "packaged main breakpoint"),
    evaluate: async expression => (await send("Runtime.evaluate", {
      expression, returnByValue: true, awaitPromise: true
    })).result.value
  };
}

export async function launch({ dir, userData, lineNumber, role, profile, events }) {
  assert.equal(await realpath(userData), userData);
  assert.equal(userData, join(dir, "data"));
  assert.match(profile, /^test-[a-f0-9]{16}$/);
  assert(["trackingHost", "autonomousHost"].includes(role));
  const slot = join(userData, "slots", profile);
  const lock = join(slot, "slot.lock");
  const env = { ...process.env, APPDATA: dir, LOCALAPPDATA: dir };
  for (const name of ["ELECTRON_RENDERER_URL", "ELECTRON_RUN_AS_NODE", "NODE_OPTIONS"]) delete env[name];
  const child = spawn(exe, [
    "--inspect-brk=127.0.0.1:0", "--user-data-dir=" + userData,
    "--disable-gpu", "--disable-background-networking", "--disable-renderer-backgrounding"
  ], { cwd: dir, env, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
  let endpoint, socket, failure;
  const pid = child.pid;
  const log = (event, values = {}) => events.push({ at: new Date().toISOString(), event, role, pid, ...values });
  child.on("error", error => { failure = error; });
  createInterface({ input: child.stderr }).on("line", line => {
    const match = /^Debugger listening on (ws:\/\/127\.0\.0\.1:\d+\/[\da-f-]+)$/.exec(line);
    if (match) endpoint = match[1];
    if (line.includes("Waiting for the debugger to disconnect")) socket?.close();
  });
  const exited = () => child.exitCode !== null || child.signalCode !== null;
  const abort = async () => {
    // A failed preflight must never resume a paused app.
    if (!exited()) child.kill();
    socket?.close();
    if (pid) await until(exited, "isolated child cleanup");
  };
  try {
    await until(() => {
      if (failure) throw failure;
      if (exited()) throw new Error("Player exited before the debugger attached");
      return endpoint;
    }, "the child process inspector");
    socket = new WebSocket(endpoint);
    await once(socket, "open", { signal: AbortSignal.timeout(5000) });
    const { send, pause, scripts, evaluate } = inspector(socket);
    await send("Debugger.enable");
    // Stop before the module executes. A URL mismatch must never fall through
    // to the application's interactive role picker.
    const instrumentation = await send("Debugger.setInstrumentationBreakpoint", {
      instrumentation: "beforeScriptExecution"
    });
    await send("Runtime.runIfWaitingForDebugger");
    let stopped = await pause();
    const entry = pathToFileURL(join(archive, "out/main/main.js")).href;
    for (let i = 0; ; i++) {
      const url = scripts.get(stopped.callFrames[0].location.scriptId);
      if (url === entry) break;
      assert(i < 500 && (url?.startsWith("node:") || url === "evalmachine.<anonymous>"),
        "Unexpected startup script: " + url);
      await send("Debugger.resume");
      stopped = await pause();
    }
    await send("Debugger.removeBreakpoint", { breakpointId: instrumentation.breakpointId });
    const scriptId = stopped.callFrames[0].location.scriptId;
    const { breakpointId, actualLocation } = await send("Debugger.setBreakpoint", {
      location: { scriptId, lineNumber, columnNumber: 0 }
    });
    assert.equal(actualLocation.lineNumber, lineNumber);
    await send("Debugger.resume");
    stopped = await pause();
    assert(stopped.hitBreakpoints?.includes(breakpointId));
    const frame = async expression => (await send("Debugger.evaluateOnCallFrame", {
      callFrameId: stopped.callFrames[0].callFrameId, expression, returnByValue: true
    })).result.value;
    const initial = await frame('({ userData: app.getPath("userData"), packaged: app.isPackaged, path: app.getAppPath() })');
    assert.deepEqual(initial, { userData, packaged: true, path: archive });
    log("before-entry", { ...initial, profile });
    // No role or profile is passed until the preflight above succeeds. Only
    // replace native UI affordances, leaving the actual Stage/IPC paths intact.
    await frame(`(() => {
      globalThis.probe = { app, BrowserWindow, dialog };
      BrowserWindow.prototype.show = BrowserWindow.prototype.showInactive = () => {};
      dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
      dialog.showMessageBox = async () => ({ response: 2 });
      dialog.showErrorBox = (_, text) => { probe.error = text; };
      process.argv.push("--role=${role}", "--profile=${profile}");
    })()`);
    await send("Debugger.disable");
    const main = (fn, arg = null) => evaluate(`(${fn})(globalThis.probe,${JSON.stringify(arg)})`);
    await until(() => main(({ app, BrowserWindow, error }) => {
      if (error) throw new Error(error);
      const windows = BrowserWindow.getAllWindows();
      if (windows.some(w => w.isVisible())) throw new Error("A test window is visible");
      return app.isReady() && ["control", "stage"].every(entry => windows.some(w =>
        w.webContents.getURL().endsWith("/" + entry + "/index.html") && !w.webContents.isLoading()
      ));
    }), "hidden Control and Stage");
    assert.equal(await main(({ app }) => app.getPath("userData")), slot);
    const owner = JSON.parse(await readFile(lock, "utf8"));
    assert.equal(owner.pid, pid);
    assert.equal(owner.role, role);
    log("ready", { slot, owner });
    const renderer = (entry, fn, arg = null) => main(({ BrowserWindow }, { entry, script }) => {
      const window = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith("/" + entry + "/index.html"));
      if (!window || window.isVisible()) throw new Error("Expected a hidden " + entry + " window");
      return window.webContents.executeJavaScript(script);
    }, { entry, script: `(${fn})(window.${entry === "stage" ? "runtimePlayerStage" : "runtimePlayer"},${JSON.stringify(arg)})` });
    return {
      pid, role, main, abort,
      control: (fn, arg) => renderer("control", fn, arg),
      stage: (fn, arg) => renderer("stage", fn, arg),
      async quit() {
        await main(({ app }) => { setImmediate(() => app.quit()); });
        socket.close();
        await until(exited, "clean shutdown");
        assert.equal(child.exitCode, 0);
        await assert.rejects(stat(lock), { code: "ENOENT" });
        log("quit", { lockReleased: true, exitCode: child.exitCode });
      }
    };
  } catch (error) {
    await abort();
    throw error;
  }
}
