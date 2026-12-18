import assert from "node:assert/strict";
import { createHash, randomInt, randomUUID } from "node:crypto";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { appendFileSync, cpSync, existsSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { createRequire } from "node:module";
import { setTimeout as wait } from "node:timers/promises";
import { setupData } from "./w5-candidate.mjs";
import { checkSpace, local } from "./w4-dual-fixtures.mjs";
import { json, sha, until, verifyPackage, withPlayer } from "./w3-player.mjs";
import { button, choose, displayed } from "./w4-dual-common.mjs";
import { inspect, setOutputs } from "./w4-dual-output.mjs";
import { startMonitor } from "../frame/w4/monitor.mjs";
import { checkAddress } from "../frame/w3/verify-outputs.mjs";

// node device-switch.mjs spout|early|both|local --run [isolated-build]
// "early" chooses Temporary Defaults just after 3D calibration, before the first 2D display.
const [mode, action = "--prepare", build = "player-m6r7Bi", ...extra] = process.argv.slice(2);
assert(["spout", "both", "local", "early"].includes(mode) && ["--run", "--prepare"].includes(action) && !extra.length);
const browser = mode === "both", spout = mode !== "local";
const builds = new Map([
  ["player-m6r7Bi", "696e26ceadaca4b80f6422d5431bbe947adc85f7e5d22a82cfc6c497845441af"],
  ["player-wL4h9S", "6524fa0a764788d75bf9a589b7d5e09baf8749cfd834f7fd0a9f7c0c0ca407e0"],
]);
assert(builds.has(build), "Unknown isolated build");
checkSpace();
const dir = mkdtempSync(join(local, "w5-"));
const profile = join(dir, "data"), id = "test-" + randomUUID(), slot = join(profile, "slots", id);
const name = "RiggingLab-Stage-" + id;
const dimensions = { width: 1080, height: 1280 };
const start = performance.now();
function record(event, data) {
  const row = JSON.stringify({ event, ms: Math.round(performance.now() - start), ...data });
  console.log(row);
  appendFileSync(join(dir, "events.jsonl"), row + "\n");
}
record("prepare", { dir, build, mode });
const appDir = await verifyPackage(build, dir, false);
const { sha256 } = json(join(local, build, "manifest.json"));
assert.equal(sha256.asar, builds.get(build));
record("verified", { build, sha256 });
for (const [source, target] of [["../export/local/model", "remie-3d"], ["../frame/real/local/run-hy6RKD/model", "remie-2d"]]) {
  const path = join(import.meta.dirname, source);
  cpSync(path, join(dir, "models", target), { recursive: true, filter: p => {
    assert.equal(realpathSync(p), p);
    return true;
  } });
}
await setupData(dir, false, id);
const [three, two] = json(join(profile, "character-registry.json")).models;
const file = join(slot, "stage-selection/runtime-player.json");
const settings = json(file);
assert.equal(settings.selectedModelId, three.modelId);
Object.assign(settings.framing[two.modelId], { zoomScale: 2.117, pan: { x: -45.53, y: 966.2 } });
writeFileSync(file, JSON.stringify(settings));
assert(!existsSync(join(slot, "input-profiles")));
record("initial", { kind: three.kind, profile: false, view: settings.framing[two.modelId] });
if (action === "--prepare") process.exit(0);

async function snapshot(control, label) {
  const data = await control.evaluate(async () => {
    const api = window.runtimePlayer;
    const [input, profile, mapping, frame, render, b] = await Promise.all([
      api.input.getStatus(), api.inputProfile.getStatus(), api.modelMapping.getStatus(),
      api.liveParameters.getLatestFrame(), api.stageView.getRenderMetrics(), api.browserSource.getStatus()
    ]);
    return { packets: input.packetCount, port: input.receivePort, profile: profile.profileMode,
      temporary: profile.temporaryDefaultsActive, hasId: !!profile.activeProfileId,
      cal: profile.threeDCalibration?.valid, rev: profile.threeDCalibration?.revision,
      tracked: profile.threeDCalibration?.tracking, mapping: mapping.profileStatus.kind,
      enabled: mapping.enabledSlotCount, mapped: mapping.mappedSlotCount,
      sequence: frame?.sequence ?? null, parameters: frame?.parameterValues ?? {},
      renderCount: render?.renderCount, live: render?.liveFrameMessageCount,
      browserSequence: b.latestFrame?.sequence ?? null, browserLoaded: b.runtimeExport.loaded };
  });
  const { parameters, ...summary } = data;
  record("state", { label, ...summary, count: Object.keys(parameters).length,
    digest: createHash("sha256").update(JSON.stringify(parameters)).digest("hex").slice(0, 12) });
  return data;
}

async function test(session) {
  const { app, control, capture } = session;
  await displayed(control, three);
  await setOutputs(session, browser, spout);
  const port = randomInt(51000, 65536);
  const probe = createSocket("udp4");
  probe.bind({ port, address: "127.0.0.1", exclusive: true });
  await once(probe, "listening");
  await new Promise(resolve => probe.close(resolve));
  const nav = label => button(control.locator("nav"), label).click();
  await nav("Input");
  await control.getByLabel("Receive port", { exact: true }).fill(String(port));
  assert.equal(await control.getByLabel("iPhone IP", { exact: true }).inputValue(), "");
  await nav("Overview");
  await button(control, "Connect Input").click();
  await until(() => control.evaluate(async port => {
    const input = await window.runtimePlayer.input.getStatus();
    return input.receivePort === port && input.connectionState === "listening" && !input.iphoneHost;
  }, port), "test receiver");
  const worker = new Worker(join(import.meta.dirname, "device-switch-feed.mjs"), { workerData: { port } });
  const finished = once(worker, "exit");
  finished.catch(() => {});
  let monitor, chromium, page;
  try {
    const [{ source }] = await once(worker, "message");
    record("connected", { source, port });
    for (let i = 0; i < 3; i++) {
      await button(control, (i ? "Retry " : "") + "3D Look Forward").click();
      const phase = await until(() => control.evaluate(async () => {
        const s = (await window.runtimePlayer.inputProfile.getStatus()).threeDCalibration;
        return ["ready", "failed"].includes(s?.phase) && s.phase;
      }), "calibration");
      if (phase === "ready") break;
    }
    assert.equal((await snapshot(control, "calibrated")).cal, true);
    worker.postMessage("move");
    if (spout) monitor = await startMonitor({ name, ...dimensions, record });
    if (browser) {
      const { chromium: engine } = createRequire(new URL("../../../apps/editor/package.json", import.meta.url))("@playwright/test");
      chromium = await engine.launch({ channel: "chromium", headless: true, args: ["--enable-webgl", "--use-angle=d3d11"] });
      page = await chromium.newPage({ viewport: dimensions, deviceScaleFactor: 1 });
      const address = checkAddress(await control.evaluate(() => window.runtimePlayer.browserSource.getStatus()));
      await page.goto(address).catch(() => { throw Error("Isolated Browser Source failed"); });
    }
    async function sample(label, flat) {
      await wait(350);
      await capture(label);
      const stage = flat && app.windows().find(page => page.url().endsWith("/stage/index.html"));
      if (flat && !browser) await control.evaluate(() => window.runtimePlayer.stageView.focusStage().then(() => true));
      if (page && flat) await page.waitForFunction(() =>
        document.querySelector(".browser-source-stage-canvas")?.parentElement.dataset.browserSourceStageRenderStatus === "rendering",
        undefined, { timeout: 20000 });
      if (label === "temporary-two") {
        if (!browser) {
          const start = performance.now();
          for (let n = 0; performance.now() - start < 12000; n++) {
            if ((await snapshot(control, "settling-" + n)).live > 0) break;
            await wait(500);
          }
        }
        await wait(2000);
      }
      for (let i = 0; i < 3; i++) {
        const tag = label + "-" + i;
        const data = await snapshot(control, tag);
        assert.equal(data.port, port);
        if (monitor) {
          const row = await monitor.capture(tag);
          record("spout", { tag, hash: sha(join(monitor.directory, row.file)) });
        }
        if (page) {
          const path = join(dir, "browser-" + tag + ".png");
          await page.screenshot({ path, omitBackground: true });
          record("browser", { tag, hash: sha(path) });
        }
        if (stage) {
          const path = join(dir, tag + ".png");
          const image = await app.evaluate(async ({ BrowserWindow }) => {
            const window = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith("/stage/index.html"));
            if (!window?.isVisible()) return null;
            const frame = await Promise.race([window.webContents.capturePage(), new Promise(resolve => setTimeout(resolve, 1000))]);
            return !frame || frame.isEmpty() ? null : frame.toPNG().toString("base64");
          });
          if (image) writeFileSync(path, Buffer.from(image, "base64"));
          record("stage", { tag, hash: image && sha(path) });
        }
        await wait(370);
      }
    }
    await sample("initial-three", false);
    if (mode !== "early") {
      await choose(control, two);
      await sample("first-two", true);
      await choose(control, three);
      await sample("returned-three", false);
      await choose(control, two);
      await sample("second-two", true);
    }
    await nav("Input");
    await button(control, "Use Temporary Defaults").click();
    record("temporary-selected");
    await nav("Overview");
    if (mode === "early") {
      const current = await snapshot(control, "temporary-before-switch");
      assert(current.cal && current.temporary);
      await choose(control, two);
      await snapshot(control, "temporary-immediate");
    }
    await sample("temporary-two", true);
    await choose(control, three);
    await sample("temporary-three", false);
  } finally {
    worker.postMessage("stop");
    await finished;
    await chromium?.close();
    await monitor?.stop();
    await control.evaluate(() => window.runtimePlayer.input.disconnect().then(() => true));
  }
}
const config = { appDir, dir, profile, slot, name, record, dimensions };
try { await withPlayer(config, test); }
finally { await inspect(config, false); }
record("complete");
