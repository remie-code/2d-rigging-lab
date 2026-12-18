import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { app, BrowserWindow, ipcMain as ipc, session } from "electron";
import { loadRuntimeExportDirectory } from "../../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-directory-loader.ts";
import { readInput } from "../inputs/read.mjs";
import { models, report, verifyInput } from "./report.mjs";

const json = path => JSON.parse(readFileSync(path, "utf8"));
const save = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2), { flag: "wx" });
const plan = json("plan.json");
app.setPath("userData", resolve("profile"));
app.setPath("sessionData", resolve("profile"));
app.commandLine.appendSwitch("force-device-scale-factor", "1");
app.commandLine.appendSwitch("disable-background-networking");

function fail(error) {
  console.error(error);
  app.exit(1);
}

async function load(name) {
  const model = models[name];
  const directory = join(process.env.RIGGING_ROOT ?? "C:/workspace/remie/rigging", model.directory);
  const { payload } = await loadRuntimeExportDirectory(directory);
  const input = await readInput(resolve("../../../inputs/local/w0", name + ".json"));
  const artifacts = {
    manifest: json(join(directory, "runtime-export.json")),
    model: json(join(directory, payload.artifacts.manifest.paths.model))
  };
  const identity = verifyInput(input, payload.summary.packageRevision, artifacts, {
    ...model, modelId: name + "-r" + model.revision
  });
  return { plan, payload, identity, frames: input.frames, periodMs: model.periodMs, offsetMs: model.offsetMs };
}

async function run() {
  await app.whenReady();
  session.defaultSession.webRequest.onBeforeRequest((request, respond) =>
    respond({ cancel: !request.url.startsWith("data:") }));
  const windows = new Map(), memory = [], results = {};
  const ready = Promise.withResolvers(), finished = Promise.withResolvers();
  let startMs, timer, readyCount = 0, doneCount = 0;
  const sample = () => memory.push({
    elapsedMs: Date.now() - startMs,
    processes: app.getAppMetrics().map(({ type, pid, memory }) => ({ type, pid, memory }))
  });
  ipc.handle("load", ({ sender }) => load(windows.get(sender).name));
  ipc.handle("ready", () => {
    if (++readyCount === plan.models.length) {
      startMs = Date.now() + 500 + plan.warmupMs;
      sample();
      timer = setInterval(sample, 1000);
      ready.resolve(startMs);
    }
    return ready.promise;
  });
  // Keep post-measurement reloads and file writes out of both renderers' intervals.
  ipc.handle("finished", () => {
    if (++doneCount === plan.models.length) {
      clearInterval(timer);
      sample();
      finished.resolve();
    }
    return finished.promise;
  });
  ipc.once("failure", (_, error) => fail(error));
  ipc.on("complete", ({ sender }, { rows, ...details }) => {
    try {
      const { name } = windows.get(sender);
      save(name + ".json", rows);
      results[name] = { ...details, pid: sender.getOSProcessId(), measurement: report(rows, plan.measureMs) };
      if (Object.keys(results).length === plan.models.length) {
        save("summary.json", { plan, startMs, versions: process.versions, results, memory });
        app.exit(0);
      }
    } catch (error) { fail(error); }
  });
  for (const name of plan.models) {
    const win = new BrowserWindow({
      show: false, width: plan.width, height: plan.height, useContentSize: true,
      webPreferences: {
        sandbox: true, preload: resolve("preload.cjs"), backgroundThrottling: false, offscreen: true
      }
    });
    windows.set(win.webContents, { name, win });
    win.webContents.setFrameRate(plan.fps);
    win.webContents.on("render-process-gone", (_, details) => fail(details));
    win.webContents.on("preload-error", (_, path, error) => fail(error));
    await win.loadURL("data:text/html,<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'\"><canvas></canvas>");
  }
}

run().catch(fail);
