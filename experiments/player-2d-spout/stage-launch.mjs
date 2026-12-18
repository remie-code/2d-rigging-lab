import assert from "node:assert/strict";
import childProcess from "node:child_process";
import dgram from "node:dgram";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, dialog } from "electron";
import { checkLaunch, checkSender, checkStageInput } from "./stage-guards.mjs";

export async function until(label, get, timeout = 20000) {
  const end = performance.now() + timeout;
  do {
    const result = await get();
    if (result) return result;
    await delay(100);
  } while (performance.now() < end);
  throw new Error("Timed out waiting for " + label);
}

// Run only in a disposable test Electron process, before importing the copied main.
export async function launchStage(config, metrics) {
  checkLaunch(config, process.cwd(), process.argv);
  assert(!app.isPackaged && !process.env.ELECTRON_RENDERER_URL);
  app.setPath("appData", config.appData);
  app.setPath("userData", config.profile);
  app.setPath("sessionData", config.profile);
  app.setPath("pictures", config.appData);
  app.commandLine.appendSwitch("force-device-scale-factor", "1");
  const children = [];
  const spawn = childProcess.spawn;
  childProcess.spawn = (file, args, options) => {
    checkSender(config, file, args);
    const child = spawn(file, args, options);
    children.push(child);
    metrics?.attach(child, file, args);
    return child;
  };
  dgram.createSocket = () => { throw new Error("UDP disabled in isolated Stage"); };
  syncBuiltinESMExports();
  dialog.showErrorBox = (title, message) => {
    console.error(title, message);
    app.exit(1);
  };
  dialog.showOpenDialog = async (_, options) => {
    assert.deepEqual(options.properties, ["openDirectory"]);
    return { canceled: false, filePaths: [config.model] };
  };
  app.on("browser-window-created", (_, win) => {
    win.show = win.showInactive = () => {};
    win.webContents.on("preload-error", (_, path, error) => console.error(path, error));
  });
  await import(pathToFileURL(join(config.dir, "out/main/main.js")).href);
  assert.equal(app.getPath("userData"), config.slot);
  function find(entry) {
    const url = pathToFileURL(join(config.dir, "out/renderer", entry, "index.html")).href;
    return BrowserWindow.getAllWindows().find(win =>
      win.webContents.getURL() === url && !win.webContents.isLoadingMainFrame());
  }
  const control = await until("Control", () => find("control"));
  const preview = await until("Stage", () => find("stage"));
  const evaluate = script => control.webContents.executeJavaScript(script);
  const api = (method, ...args) => evaluate("window.runtimePlayer." + method + "(..." + JSON.stringify(args) + ")");
  await checkStageInput(config.role, api);
  return { control, preview, api, evaluate, children };
}
