import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { app, BrowserWindow, ipcMain } from "electron";
import { createSpout2Output } from "../../apps/runtime-player/src/main/outputs/spout2/spout2-output.ts";
import { loadRuntimeExportDirectory } from "../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-directory-loader.ts";

const dir = process.cwd();
app.setPath("userData", join(dir, "profile"));
app.commandLine.appendSwitch("force-device-scale-factor", "1");
app.on("window-all-closed", () => {}); // Stop and restart with no preview.

async function referenceFrame(payload) {
  const win = new BrowserWindow({
    show: false, webPreferences: { sandbox: true, preload: join(dir, "reference.cjs") }
  });
  ipcMain.handle("payload", () => payload);
  try {
    return await new Promise((resolve, reject) => {
      ipcMain.once("failure", (_, error) => reject(new Error(error)));
      ipcMain.once("frame", (_, bytes, info) => resolve({ bytes, info }));
      win.webContents.on("preload-error", (_, path, error) => reject(error));
      win.loadURL("data:text/html,<canvas width='1080' height='1920'></canvas>").catch(reject);
    });
  } finally {
    win.destroy();
    ipcMain.removeHandler("payload");
    ipcMain.removeAllListeners("failure");
  }
}

async function run() {
  await app.whenReady();
  const { payload } = await loadRuntimeExportDirectory("C:/workspace/remie/rigging/second-rigging-6-sol/runtime-export");
  assert.equal(payload.summary.packageRevision, 2242);
  const { bytes, info } = await referenceFrame(payload);
  writeFileSync("reference.rgba", bytes);
  const [slotName, helperPath, probe] = process.argv.slice(-3);
  const output = createSpout2Output({ slotName, helperPath, preloadPath: join(dir, "product.cjs") });
  assert.equal(output.senderName, "RiggingLab-Stage-" + slotName);
  const readings = [], failures = [];
  for (const file of ["first.rgba", "restart.rgba"]) {
    let disconnected = false;
    try {
      await output.start(sink => {
        sink.publishRuntimeExportLoaded(payload);
        return () => { disconnected = true; };
      }, error => failures.push(error));
      const { stdout } = await promisify(execFile)(probe, ["receive", output.senderName, file, "5000"],
        { windowsHide: true, timeout: 10000 });
      const row = JSON.parse(stdout);
      assert.deepEqual([row.name, row.width, row.height, row.dxgiFormat], [output.senderName, 1080, 1920, 28]);
      readings.push(row);
    } finally {
      await output.stop();
    }
    assert(disconnected);
    assert.equal(BrowserWindow.getAllWindows().length, 0);
    assert.deepEqual(failures, []);
  }
  writeFileSync("render.json", JSON.stringify({
    electron: process.versions.electron, revision: payload.summary.packageRevision, info, readings
  }, null, 2));
}

run().then(() => app.exit(0)).catch(error => {
  console.error(error);
  app.exit(1);
});
