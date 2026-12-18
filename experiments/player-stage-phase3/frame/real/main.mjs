import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { app, BrowserWindow } from "electron";
import { assertPrivateExecutable } from "../../../player-2d-spout/stage-guards.mjs";
import { createSpout2Output } from "../../../../apps/runtime-player/src/main/outputs/spout2/spout2-output.ts";
import { inspectSpout2Sender } from "../../../../apps/runtime-player/src/main/outputs/spout2/spout2-inspect.ts";
import { loadRuntimeExportDirectory } from "../../../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-directory-loader.ts";
import { parseRuntimePlayerStageViewTransform } from "../../../../apps/runtime-player/src/main/window-state/window-state-document.ts";
import { captures, legacy, pose } from "./cases.mjs";

const dir = process.cwd();
const { helper, probe, hashes, slotName } = JSON.parse(readFileSync("build.json", "utf8"));
assert.match(slotName, /^test-[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
const name = "RiggingLab-Stage-" + slotName;
assert.equal(app.commandLine.getSwitchValue("user-data-dir"), join(dir, "profile"));
app.setPath("userData", join(dir, "profile"));
app.setPath("sessionData", join(dir, "profile"));
app.commandLine.appendSwitch("force-device-scale-factor", "1");
app.on("window-all-closed", () => {});

async function preview(payload, view, report) {
  const win = new BrowserWindow({
    show: false, webPreferences: {
      sandbox: true, backgroundThrottling: false, preload: join(dir, "capture.cjs")
    }
  });
  const ipc = win.webContents.ipc;
  const pending = new Set(Object.keys(captures));
  ipc.handle("fixture", () => ({ payload, view }));
  ipc.handle("record", (_, label, rgba, gpu) => {
    assert(pending.delete(label));
    const { width, height } = captures[label];
    assert.equal(rgba.length, width * height * 4);
    writeFileSync(label + ".rgba", rgba);
    report.gpu = gpu;
  });
  try {
    await new Promise((resolve, reject) => {
      ipc.once("failure", (_, error) => reject(new Error(error)));
      ipc.once("done", resolve);
      win.webContents.on("preload-error", (_, path, error) => reject(error));
      win.webContents.on("render-process-gone", (_, details) => reject(new Error(details.reason)));
      win.loadURL("data:text/html,<body></body>").catch(reject);
    });
    assert.equal(pending.size, 0);
  } finally {
    win.destroy();
  }
}

async function send(payload, view, frame, label) {
  const { pixelWidth: width, pixelHeight: height } = frame;
  const inspect = () => inspectSpout2Sender(helper, name);
  assertPrivateExecutable(helper, hashes.helper);
  const before = await inspect();
  assert.deepEqual(before, { state: "absent", name });
  const output = createSpout2Output({
    slotName, helperPath: helper, preloadPath: join(dir, "spout.cjs"), getFrame: () => frame
  });
  assert.equal(output.senderName, name);
  let disconnected = false, during, received;
  const failures = [];
  try {
    await output.start(sink => {
      sink.publishRuntimeExportLoaded(payload);
      sink.publishStageDisplayState({ frame, stageWindow: { bounds: null }, stageView: { transform: view } });
      sink.publishLiveParameterFrame(pose(payload));
      return () => { disconnected = true; };
    }, error => failures.push(error));
    during = await inspect();
    assert.deepEqual(during, { state: "present", name, width, height, dxgiFormat: 28 });
    assertPrivateExecutable(probe, hashes.probe);
    const { stdout } = await promisify(execFile)(probe, ["receive", name, label + "-received.rgba", "5000"],
      { windowsHide: true, timeout: 10000 });
    received = JSON.parse(stdout);
    assert.deepEqual([received.name, received.width, received.height, received.dxgiFormat], [name, width, height, 28]);
  } finally {
    await output.stop();
  }
  const after = await inspect();
  assert.deepEqual(after, before);
  assert(disconnected);
  assert.equal(BrowserWindow.getAllWindows().length, 0);
  assert.deepEqual(failures, []);
  return { before, during, received, after };
}

async function run() {
  await app.whenReady();
  const { payload } = await loadRuntimeExportDirectory(join(dir, "model"));
  const revision = payload.summary.packageRevision;
  assert.equal(revision, 2242);
  const view = parseRuntimePlayerStageViewTransform(legacy);
  assert.deepEqual(view, { coordinateSpace: "stage-frame-center-v2", zoomScale: 1.75, pan: { x: 234, y: 980 } });
  assert.deepEqual(parseRuntimePlayerStageViewTransform(view), view);
  const report = { electron: process.versions.electron, revision, legacy, view, pose: pose(payload).parameterValues,
    captures, spout: {} };
  try {
    await preview(payload, view, report);
    for (const [label, entry] of Object.entries(captures)) {
      if (entry.send) report.spout[label] = await send(payload, view, entry.frame, label);
    }
  } finally {
    writeFileSync("render.json", JSON.stringify(report, null, 2));
  }
}

run().then(() => app.exit(0)).catch(error => {
  console.error(error);
  app.exit(1);
});
