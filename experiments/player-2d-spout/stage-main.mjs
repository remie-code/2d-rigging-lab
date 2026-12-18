import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { app, BrowserWindow } from "electron";
import { assertPrivateExecutable, checkBrowserUrl } from "./stage-guards.mjs";
import { launchStage, until } from "./stage-launch.mjs";
import { occupy, receive } from "./stage-probe.mjs";

const config = JSON.parse(readFileSync("stage.json", "utf8"));
const index = Number(process.env.STAGE_TRIAL);
const report = { index, pid: process.pid, version: process.versions.electron, events: [] };
const spawnCompetitor = childProcess.spawn.bind(childProcess);
function record(event) {
  report.events.push(event);
  writeFileSync("trial-" + index + ".json", JSON.stringify(report, null, 2));
}

async function run() {
  const { control, preview, api, evaluate, children } = await launchStage(config);
  const output = () => api("outputs.getStatus");
  const browser = () => api("browserSource.getStatus");
  const live = () => children.filter(child => child.exitCode === null && child.signalCode === null);
  const running = async (browserOn, spoutOn, collision = false) => {
    const status = await until("routes " + [browserOn, spoutOn], async () => {
      const now = await output();
      if (!collision && now.spout2.state === "error") throw new Error(now.spout2.error);
      if (now.browser.state === "error") throw new Error(now.browser.error);
      return now.browser.state === (browserOn ? "running" : "stopped") &&
        now.spout2.state === (collision ? "error" : spoutOn ? "running" : "stopped") && now;
    });
    assert.equal(status.browser.enabled, browserOn);
    assert.equal(status.spout2.enabled, spoutOn);
    assert.equal(status.senderName, config.name);
    assert.equal(status.browser.settingsError, null);
    assert.equal(status.spout2.settingsError, null);
    if (collision) assert.match(status.spout2.error, /already in use/);
    assert.equal(live().length, spoutOn && !collision ? 1 : 0);
    const bs = await browser();
    if (!browserOn) {
      assert.equal(bs.connectedClientCount, 0);
      assert.equal(bs.browserSourceUrl, null);
      assert.equal(bs.state, "stopped");
    }
    record({ status, clients: bs.connectedClientCount, port: bs.port, helper: live()[0]?.pid });
  };
  const capture = async (label, predicate = () => true) => {
    const frame = await until(label, async () => {
      const row = await receive(config, index + "-" + label);
      return row.opaque > 50000 && row.partial > 500 && row.transparent > 50000 && predicate(row) && row;
    });
    record(frame);
    return frame;
  };
  const click = async (kind, retry = false) => {
    // Target the named output section, independent of translated button text.
    const label = kind === "browser" ? "Browser Source" : "Spout2";
    const clicked = await until("output button", () => evaluate(
      '(() => {const button = document.querySelector(\'section[aria-label="' + label +
      '"]\')?.querySelectorAll("button")[' + Number(retry) +
      ']; if (!button || button.disabled) return false; button.click(); return button.textContent;})()'
    ));
    record({ clicked });
  };
  let original;
  const checkHttp = async (fallback = false) => {
    const state = await browser();
    const url = checkBrowserUrl(state.browserSourceUrl);
    const auth = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(5000) });
    assert.equal(auth.status, 200);
    assert.match(await auth.text(), /browser-source-assets/);
    const denied = await fetch(url.origin + url.pathname, { redirect: "error", signal: AbortSignal.timeout(5000) });
    assert.equal(denied.status, 401);
    await denied.body?.cancel();
    original ??= url;
    assert.equal(url.search, original.search);
    assert.equal(url.port !== original.port, fallback);
    assert.equal(state.runtimeExport.summary?.packageRevision, 2242);
    const urlHash = createHash("sha256").update(url.href).digest("hex");
    record({ urlHash, port: state.port, fallback, auth: auth.status, denied: denied.status });
    return url;
  };
  const rendering = async () => {
    const bs = await until("Browser Source WebGL", async () => {
      const state = await browser();
      const diagnostics = state.latestRendererDiagnostics;
      return state.connectedClientCount === 1 && diagnostics?.webgl2Available === "available" &&
        diagnostics.runtimeExportLoaded && diagnostics.renderStatus === "rendering" && state;
    });
    record({ clients: bs.connectedClientCount, renderer: bs.latestRendererDiagnostics.renderStatus,
      clientId: bs.latestRendererDiagnostics.clientId, webgl2: bs.latestRendererDiagnostics.webgl2Available });
  };

  const before = [[true, false], [true, true], [false, true], [false, false], [true, false]][index];
  await running(...before);
  if (index === 0) {
    assert.equal(children.length, 0);
    const registration = await api("characters.register", { characterName: "Stage Test", modelName: "r2242" });
    assert.equal(registration.result, "registered", registration.message);
    const selected = await api("characters.select", registration.modelId);
    assert.equal(selected.result, "loaded", selected.message);
  }
  const loaded = await until("r2242", async () => {
    const state = await api("runtimeExport.getStatus");
    return state.loaded && state;
  });
  assert.equal(loaded.summary.packageRevision, 2242);
  assert.equal(loaded.directoryPath, config.model);
  const selection = await api("characters.read");
  assert.equal(selection.list.models.length, 1);
  assert.equal(selection.status.selectedModelId, selection.list.models[0].modelId);
  record({ revision: loaded.summary.packageRevision, modelId: selection.status.selectedModelId,
    operation: loaded.operation, previewId: preview.id });

  if (before[0]) await checkHttp();
  if (before[1]) await capture("restored");
  else record(await receive(config, index + "-off", true));

  if (index === 0 || index === 1) {
    const client = new BrowserWindow({ show: false, width: 540, height: 960,
      webPreferences: { sandbox: true, backgroundThrottling: false, partition: "stage-guest" } });
    await client.loadURL(original.href);
    await rendering();
    if (index === 0) {
      // Reserve the test name in the private registry, without sending a model.
      assertPrivateExecutable(config.helper, config.hashes.helper);
      const other = spawnCompetitor(config.helper, ["send", config.name, "2", "2"],
        { windowsHide: true, timeout: 30000 });
      const closed = once(other, "close");
      try {
        other.stdin.write(Buffer.alloc(16));
        const ready = await Promise.race([once(other.stdout, "data"), closed]);
        assert.equal(JSON.parse(ready[0]).name, config.name);
        await click("spout2");
        await running(true, true, true);
        await rendering();
        await checkHttp();
      } finally {
        other.stdin.end();
        assert.equal((await closed)[0], 0);
      }
      await click("spout2", true);
      await running(true, true);
      const first = await capture("connected");
      const pid = live()[0].pid;
      preview.close();
      await until("preview closed", () => preview.isDestroyed());
      const transform = await api("stageView.getViewTransform");
      await api("stageView.reportViewTransform", { ...transform, pan: { ...transform.pan, x: transform.pan.x + 60 } });
      await capture("closed-shifted", row => row.centerX > first.centerX + 10);
      await rendering();
      await api("stageView.reportViewTransform", transform);
      await capture("closed-reset", row => Math.abs(row.centerX - first.centerX) < 2);
      assert.equal(live()[0].pid, pid);
      assert(preview.isDestroyed());
      record({ previewClosed: true, sameHelper: pid });
      client.destroy();
      await until("client disconnect", async () => (await browser()).connectedClientCount === 0);
    } else {
      const pid = live()[0].pid;
      await click("browser");
      await running(false, true);
      client.destroy();
      const release = await occupy(Number(original.port));
      try {
        await click("browser");
        await running(true, true);
        await checkHttp(true);
        await capture("fallback");
        await click("browser");
        await running(false, true);
      } finally {
        await release();
      }
      await click("browser");
      await running(true, true);
      await checkHttp();
      await click("browser");
      await running(false, true);
      await capture("alone");
      assert.equal(live()[0].pid, pid);
    }
  } else if (index === 2) {
    await click("spout2");
    await running(false, false);
    record(await receive(config, "after-off", true));
  } else if (index === 3) {
    await click("browser");
    await running(true, false);
    await checkHttp();
  }
  assert.equal((await api("input.getStatus")).connectionState, "idle");
  app.once("will-quit", () => record({ willQuit: true, children: children.map(child =>
    ({ pid: child.pid, code: child.exitCode, signal: child.signalCode })) }));
  control.close();
}

run().catch(error => {
  console.error(error);
  record({ failure: error.message });
  app.exit(1);
});
