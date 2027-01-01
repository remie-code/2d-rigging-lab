// Run with the local Electron executable, the W0 2D renderer directory, then the replay directory.
const { app, BrowserWindow, ipcMain } = require("electron");
const { spawn } = require("node:child_process");
const { readFileSync, appendFileSync, existsSync } = require("node:fs");
const { resolve, join } = require("node:path");
const { deserialize } = require("node:v8");

const library = resolve(process.argv.at(-2));
const output = resolve(process.argv.at(-1));
const jobs = JSON.parse(readFileSync(join(output, "2d.jobs.json"), "utf8"));
const log = message => appendFileSync(join(output, "2d.log"), new Date().toISOString() + " " + message + "\n");
const model = deserialize(readFileSync(join(library, "model.bin")));
if (model.graph.packageRevision !== 844) throw Error("Expected r844");
const filename = id => join(output, "2d-" + id + ".mp4");
if (jobs.length !== 3 || jobs.some(({id, frames}, i) =>
  id !== i || frames.length !== 750 || frames.some(pair => pair.length !== 2) || existsSync(filename(id)))) {
  throw Error("Expected three paired 750-frame jobs and an unused destination");
}

app.setPath("userData", join(output, "2d-cache"));
app.commandLine.appendSwitch("disable-background-timer-throttling");
let window, encoder, done;
function finish(error) {
  if (error) encoder?.kill();
  log(error || "DONE");
  app.exit(error ? 1 : 0);
}
process.on("uncaughtException", error => finish(error.stack));
app.whenReady().then(async () => {
  window = new BrowserWindow({ show: false, width: 640, height: 720, webPreferences: {
    preload: join(library, "bundle.js"), backgroundThrottling: false,
    sandbox: true, nodeIntegration: false, contextIsolation: true
  } });
  window.webContents.on("render-process-gone", (_, info) => finish(info.reason));
  window.webContents.on("preload-error", (_, _file, error) => finish(error.stack));
  ipcMain.handle("load", () => ({ ...model, jobs }));
  ipcMain.handle("begin", (_, i) => {
    log("start " + i);
    encoder = spawn("ffmpeg", ["-v", "error", "-n", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", "1248x660",
      "-r", "30", "-i", "-", "-an", "-c:v", "libx264", "-threads", "4", "-preset", "fast", "-crf", "14",
      "-pix_fmt", "yuv420p", "-movflags", "+faststart", filename(i)],
      { windowsHide: true, stdio: ["pipe", "ignore", "pipe"] });
    encoder.stderr.on("data", log);
    encoder.stdin.on("error", error => finish(error.message));
    done = new Promise(resolve => encoder.on("close", resolve));
  });
  ipcMain.handle("frame", (_, bytes) => new Promise((resolve, reject) => {
    encoder.stdin.write(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
      error => error ? reject(error) : resolve(true));
  }));
  ipcMain.handle("end", async (_, n, elapsed) => {
    encoder.stdin.end();
    if (await done) throw Error("Encoder failed");
    log(n + " frames / " + Math.round(elapsed) + " ms");
  });
  ipcMain.on("perf", (_, info) => log(info));
  ipcMain.on("finish", (_, error) => finish(error));
  await window.loadFile(join(library, "page.html"));
}).catch(error => finish(error.stack));
