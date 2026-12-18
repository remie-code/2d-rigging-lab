import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deserialize } from "node:v8";
import { app, BrowserWindow } from "electron";

const dir = process.cwd();
const profile = join(dir, "profile");
assert.equal(app.commandLine.getSwitchValue("user-data-dir"), profile);
app.setPath("userData", profile);
app.setPath("sessionData", profile);
app.commandLine.appendSwitch("force-device-scale-factor", "1");
async function run() {
  await app.whenReady();
  const fixture = deserialize(readFileSync("fixture.bin"));
  const win = new BrowserWindow({ show: false, webPreferences: {
    sandbox: true, backgroundThrottling: false, preload: join(dir, "capture.cjs")
  } });
  const ipc = win.webContents.ipc;
  const pending = new Set(fixture.cases.map(({ label }) => label));
  ipc.handle("fixture", () => fixture);
  ipc.handle("record", (_, label, png) => {
    assert(pending.delete(label) && /^[a-z0-9-]+$/.test(label));
    writeFileSync(label + ".png", png);
  });
  await new Promise((resolve, reject) => {
    ipc.once("failure", (_, error) => reject(new Error(error)));
    ipc.once("done", (_, renderer) => { console.log(renderer); resolve(); });
    win.webContents.on("preload-error", (_, path, error) => reject(error));
    win.webContents.on("render-process-gone", (_, details) => reject(new Error(details.reason)));
    win.loadURL("data:text/html,<body></body>").catch(reject);
  });
  assert.equal(pending.size, 0);
}
run().then(() => app.exit(0)).catch(error => { console.error(error); app.exit(1); });
