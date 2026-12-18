import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { app, BrowserWindow, ipcMain } from "electron";
import { loadRuntimeExportDirectory } from "../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-directory-loader.ts";
import { probe } from "./transport.mjs";
import { setupBenchmark } from "./bench-main.mjs";

const model = "C:/workspace/remie/rigging/second-rigging-6-sol/runtime-export";
app.setPath("userData", join(process.cwd(), "profile"));
app.commandLine.appendSwitch("force-device-scale-factor", "1");

function fail(reason) {
  console.error(reason);
  app.exit(1);
}

awaitReady().catch(fail);

async function awaitReady() {
  await app.whenReady();
  const { payload } = await loadRuntimeExportDirectory(model);
  if (payload.summary.packageRevision !== 2242) throw new Error("Expected r2242");
  const bench = process.argv.at(-1) === "bench";
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: join(process.cwd(), "preload.cjs"), sandbox: true,
      backgroundThrottling: !bench, offscreen: bench
    }
  });
  if (bench) win.webContents.setFrameRate(60);
  win.webContents.on("render-process-gone", (_, details) => fail(details));
  win.webContents.on("preload-error", (_, path, error) => fail(error));
  ipcMain.handle("payload", () => payload);
  ipcMain.once("failure", (_, error) => fail(error));
  if (bench) setupBenchmark(payload, fail);
  ipcMain.once("frame", async (_, rgba, info) => {
    try {
      const metadata = {
        ...info,
        summary: payload.summary,
        atlasDigest: payload.texturePage.metadata.digest,
        electron: process.versions.electron,
        chromium: process.versions.chrome,
        webgl: app.getGPUFeatureStatus().webgl
      };
      writeFileSync("stage.rgba", rgba);
      if (process.argv.at(-1) === "probe") metadata.transport = await probe(rgba, info);
      writeFileSync("render.json", JSON.stringify(metadata, null, 2));
      app.exit(0);
    } catch (error) {
      fail(error);
    }
  });
  await win.loadURL("data:text/html,<canvas width='1080' height='1920'></canvas>");
}
