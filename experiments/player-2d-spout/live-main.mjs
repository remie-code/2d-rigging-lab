import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { app, BrowserWindow } from "electron";
import { checkBrowserUrl } from "./stage-guards.mjs";
import { launchStage, until } from "./stage-launch.mjs";
import { receive } from "./stage-probe.mjs";
import { startSpoutMetrics } from "./metrics-main.mjs";
import { checkFinalBuild, compareReceived, summarizeSamples } from "./live-check.mjs";

const config = JSON.parse(readFileSync("stage.json"));
assert.equal(config.role, "autonomousHost");
const browserMode = process.env.LIVE_BROWSER_MODE;
assert(["hidden", "offscreen", "none"].includes(browserMode));
const snapshot = browserMode === "none";
const offscreen = browserMode === "offscreen";
const build = checkFinalBuild(process.cwd());
const report = {
  build, pid: process.pid, electron: process.versions.electron, role: config.role,
  sender: config.name, browserMode, clients: [], periods: [], images: [], switches: []
};
const save = () => writeFileSync(snapshot ? "snapshot-live.json" : "live.json", JSON.stringify(report, null, 2));
const now = () => performance.now();

async function run(stage, metrics) {
  const { preview, api, children } = stage;
  const browser = () => api("browserSource.getStatus");
  async function set(kind, enabled) {
    const start = now();
    const state = await api("outputs.setEnabled", kind, enabled);
    assert.equal(state.senderName, config.name);
    assert.equal(state[kind].state, enabled ? "running" : "stopped", state[kind].error);
    assert.equal(state[kind].settingsError, null);
    report.switches.push({ kind, enabled, start, end: now(), state });
    save();
  }

  const registration = await api("characters.register", { characterName: "Live test", modelName: "r2242" });
  assert.equal(registration.result, "registered", registration.message);
  const selected = await api("characters.select", registration.modelId);
  assert.equal(selected.result, "loaded", selected.message);
  const loaded = await api("runtimeExport.getStatus");
  assert.equal(loaded.summary.packageRevision, 2242);
  assert.equal(loaded.directoryPath, config.model);
  report.physiology = await api("physiology.getStatus");
  assert(report.physiology.available && report.physiology.status === "ready");
  assert.equal(report.physiology.overriddenSectionCount, 0);
  assert.equal((await api("channel.getStatus")).connection.kind, "closed");
  preview.close();
  await until("preview closed", () => preview.isDestroyed());
  report.previewClosed = preview.isDestroyed();
  report.gpu = (await app.getGPUInfo("basic")).gpuDevice;

  async function client() {
    const url = checkBrowserUrl((await browser()).browserSourceUrl);
    const guest = new BrowserWindow({
      width: 1080, height: 1920, useContentSize: true, show: false, enableLargerThanScreen: true,
      webPreferences: { offscreen, sandbox: true, backgroundThrottling: false, partition: "live-browser" }
    });
    const wc = guest.webContents;
    if (offscreen) wc.setFrameRate(60);
    await guest.loadURL(url.href);
    const viewport = () => wc.executeJavaScript(
      "({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio, visibility: document.visibilityState })"
    );
    const initial = await viewport();
    const emulated = offscreen && (initial.width !== 1080 || initial.height !== 1920);
    if (emulated) {
      const size = { width: 1080, height: 1920 };
      wc.enableDeviceEmulation({
        screenPosition: "desktop", screenSize: size, viewPosition: { x: 0, y: 0 },
        viewSize: size, deviceScaleFactor: 1, scale: 1
      });
    }
    await until("Browser Source live WebGL2", async () => {
      const state = await browser();
      const row = state.latestRendererDiagnostics;
      if (offscreen && (row?.renderMetrics?.canvasWidth !== 1080 || row?.renderMetrics?.canvasHeight !== 1920)) {
        return false;
      }
      return state.connectedClientCount === 1 && row?.webgl2Available === "available" &&
        row.renderStatus === "rendering" && row.renderMetrics?.scheduledRenderCount > 0;
    });
    const clientInfo = { initial, emulated, actual: await viewport(), offscreen: wc.isOffscreen() };
    if (offscreen) clientInfo.frameRate = wc.getFrameRate();
    report.clients.push(clientInfo);
    console.log("Browser Source", clientInfo);
    save();
    return guest;
  }

  async function measure(label, seconds, browserOn, spoutOn) {
    await delay(2500);
    const samples = [];
    const live = children.filter(child => child.exitCode === null);
    assert.equal(live.length, Number(spoutOn));
    console.log("Measuring", label, seconds, "seconds");
    metrics.begin(label);
    const start = now();
    try {
      for (let i = 0; i <= seconds; ++i) {
        const remaining = start + i * 1000 - now();
        if (remaining > 0) await delay(remaining);
        const state = await browser();
        assert.equal(state.connectedClientCount, Number(browserOn));
        assert.equal(state.state, browserOn ? "running" : "stopped");
        // getLatestFrame is suspended with the preview while a browser is connected.
        const frame = browserOn ? state.latestFrame : await api("liveParameters.getLatestFrame");
        assert(frame);
        if (offscreen && browserOn) {
          const metrics = state.latestRendererDiagnostics.renderMetrics;
          assert.deepEqual([metrics.canvasWidth, metrics.canvasHeight], [1080, 1920]);
        }
        samples.push({
          at: now(), sequence: frame.sequence, producedAtIso: frame.producedAtIso,
          renderer: state.latestRendererDiagnostics
        });
      }
    } finally {
      metrics.end();
    }
    const summary = summarizeSamples(samples);
    assert.equal(Boolean(summary.browser), browserOn);
    if (spoutOn) assert.equal(live[0].exitCode, null);
    const state = await api("outputs.getStatus");
    assert.equal(state.spout2.state, spoutOn ? "running" : "stopped");
    assert(preview.isDestroyed());
    report.periods.push({ label, seconds, state, pid: live[0]?.pid, samples, summary });
    console.log(label, summary);
    save();
  }

  async function proof(label) {
    // A full-frame reader adds GPU work; run it outside measured windows.
    const first = await receive(config, label + "-1");
    await delay(850);
    const second = await receive(config, label + "-2");
    for (const image of [first, second]) assert(image.opaque > 50000 && image.partial > 500);
    const pixels = compareReceived(readFileSync(first.label + ".rgba"), readFileSync(second.label + ".rgba"));
    report.images.push({ label, first, second, ...pixels });
    save();
  }

  await until("initial Browser Source", async () => (await browser()).state === "running");
  if (!snapshot) {
    const alone = await client();
    await measure("browser", 30, true, false);
    alone.destroy();
  }
  await set("browser", false);
  await set("spout2", true);
  await measure("spout2", 60, false, true);
  await proof(snapshot ? "snapshot-spout2" : "spout2");
  await set("spout2", false);
  report.absent = await receive(config, snapshot ? "snapshot-live-off" : "live-off", true);
  if (snapshot) {
    assert.equal((await api("channel.getStatus")).connection.kind, "closed");
    return;
  }
  metrics.begin("off");
  await delay(1000);
  metrics.end();
  await set("browser", true);
  const combined = await client();
  await set("spout2", true);
  await measure("both", 60, true, true);
  await proof("both");
  await set("spout2", false);
  combined.destroy();
  await set("browser", false);
  assert.equal((await api("channel.getStatus")).connection.kind, "closed");
}

async function main() {
  const metrics = await startSpoutMetrics({ ...config, timeoutMs: 250000, snapshot });
  let stage;
  try {
    stage = await launchStage(config, metrics);
    await run(stage, metrics);
  } finally {
    await metrics.finish();
  }
  app.once("will-quit", () => {
    report.exit = stage.children.map(child => ({ pid: child.pid, code: child.exitCode }));
    save();
  });
  stage.control.close();
}

main().catch(error => {
  report.failure = String(error.stack ?? error).replace(/token=[^&\s]+/g, "token=redacted");
  console.error(report.failure);
  save();
  app.exit(1);
});
