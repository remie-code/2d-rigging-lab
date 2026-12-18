import assert from "node:assert/strict";
import { realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createReceiver } from "../receiver/receiver.mjs";
import { validateSender, validateSize } from "../receiver/check.mjs";
import { browserPixels, verifyImages } from "./evidence.mjs";

const require = createRequire(new URL("../../../../apps/editor/package.json", import.meta.url));
const stageLocal = resolve(import.meta.dirname, "../../stage/local");

function checkIsolation(name, profile, slot) {
  validateSender(name);
  assert.equal(dirname(dirname(profile)), stageLocal);
  assert.match(basename(dirname(profile)), /^w3-[A-Za-z0-9_-]+$/);
  assert.equal(basename(profile), "data");
  assert.equal(slot, join(profile, "slots", name.slice("RiggingLab-Stage-".length)));
  assert.equal(realpathSync(slot), slot);
}

export function checkAddress(status) {
  let address;
  try { address = new URL(status.browserSourceUrl); } catch { throw Error("Missing Browser address"); }
  assert(address.protocol === "http:" && address.hostname === "127.0.0.1" &&
    address.pathname === "/stage" && address.port && Number(address.port) === status.port &&
    status.port !== 17308 && status.port !== 49983 && address.searchParams.get("token") &&
    !address.username && !address.password, "Unexpected Browser endpoint");
  return status.browserSourceUrl;
}

async function poll(read, accept, label) {
  const end = Date.now() + 30000;
  do {
    const value = await read();
    if (accept(value)) return value;
    await delay(100);
  } while (Date.now() < end);
  throw Error("Timed out checking " + label);
}

// Observe the real WS, without mocking the handshake, data or retry logic.
// Only the secondary tab will deliberately drop a connection.
export function observeSocket() {
  const stats = { opened: 0, empty: 0, loaded: 0, closed: 0, emptyResync: 0, invalid: 0 };
  let current;
  window.__w3Stats = stats;
  window.__w3Disconnect = () => current.close();
  window.WebSocket = class extends WebSocket {
    constructor(...args) {
      super(...args);
      current = this;
      this.addEventListener("open", () => stats.opened++);
      this.addEventListener("close", () => stats.closed++);
      this.addEventListener("message", ({ data }) => {
        // Avoid parsing a second full copy of the model's textures.
        if (typeof data !== "string" || !data.slice(0, 128).includes("runtime-export-")) return;
        if (data.length > 65536) {
          stats.loaded++;
          return;
        }
        const message = JSON.parse(data);
        if (!["runtime-export-resync", "runtime-export-changed"].includes(message.type)) return;
        if (message.runtimeExport !== null) {
          stats.loaded++;
          return;
        }
        stats.empty++;
        if (message.runtimeExportStatus.loaded || message.activeVariantSelection.state !== "disabled" ||
            message.effectiveDynamicsTuning !== null) stats.invalid++;
        if (message.type === "runtime-export-resync") {
          stats.emptyResync++;
          if (message.latestFrame !== null || message.stageDisplayState.stageView.transform !== null ||
              message.stageDisplayState.stageWindow.bounds !== null) stats.invalid++;
        }
      });
    }
  };
}

export async function verifyOutputs({ control, name, slot, profile, select2d, select3d, record }) {
  checkIsolation(name, profile, slot);
  const readOutputs = () => control.evaluate(() => window.runtimePlayer.outputs.getStatus());
  const readBrowser = () => control.evaluate(() => window.runtimePlayer.browserSource.getStatus());
  const initial = await readOutputs();
  assert.equal(initial.senderName, name);
  assert.equal(initial.frameError, null);
  for (const kind of ["browser", "spout2"]) {
    assert(!initial[kind].enabled && initial[kind].state === "stopped");
  }
  assert.equal((await readBrowser()).port, null);
  const size = { width: initial.frame.pixelWidth, height: initial.frame.pixelHeight };
  validateSize(size);
  const receiver = createReceiver({ name, generation: "w3" });
  record("outputs-begin", { receiver: basename(receiver.directory), size });
  await receiver.expectAbsent("initial-off");

  async function ready(kind, enabled) {
    const status = await poll(readOutputs, current => {
      assert.equal(current.senderName, name);
      assert.deepEqual(current.frame, initial.frame);
      assert(!current[kind].error && !current[kind].settingsError, kind + " status failed");
      return current[kind].enabled === enabled && current[kind].state === (enabled ? "running" : "stopped");
    }, kind);
    record("output-state", { kind, enabled, state: status[kind].state });
  }

  async function toggle(kind, enabled) {
    const title = kind === "browser" ? "Browser Source" : "Spout2";
    await control.getByRole("button", { name: "Overview", exact: true }).click();
    const action = (enabled ? "Start " : "Stop ") + title;
    await control.getByRole("button", { name: action, exact: true }).click();
    await ready(kind, enabled);
  }

  let chromium;
  let observed;
  let errors = 0;
  const warnings = [];
  let step = "start";
  try {
    await toggle("browser", true);
    const status = await poll(readBrowser, s => s.runtimeExport.loaded, "2D Browser startup");
    const address = checkAddress(status);
    const identity = status.runtimeExport.summary.packageId;
    const savedView = status.stageDisplayState.stageView.transform;
    assert(savedView);
    await toggle("spout2", true);
    chromium = await require("@playwright/test").chromium.launch({
      channel: "chromium", headless: true, args: ["--enable-webgl", "--use-angle=d3d11"]
    });
    const context = await chromium.newContext({ viewport: size, deviceScaleFactor: 1 });
    context.on("weberror", () => { errors++; });
    context.on("console", message => {
      if (warnings.length >= 10 || !["warning", "error"].includes(message.type())) return;
      warnings.push({ type: message.type(), gl: /WebGL|context|ANGLE/i.test(message.text()) });
    });
    await context.addInitScript(observeSocket);
    const original = await context.newPage();
    let navigations = 0;
    original.on("framenavigated", f => { if (f === original.mainFrame()) navigations++; });

    async function shot(page, label, empty, clients, resyncs = 0) {
      observed = page;
      step = "browser-" + label;
      await page.bringToFront();
      const current = await poll(readBrowser, s =>
        s.connectedClientCount === clients && s.runtimeExport.loaded === !empty, step);
      assert(current.browserSourceUrl === address && page.url() === address, "Browser address changed");
      assert.deepEqual(current.stageDisplayState.frame, initial.frame);
      if (empty) {
        assert.equal(current.runtimeExport.summary, null);
        assert.equal(current.latestFrame, null);
        assert.equal(current.stageDisplayState.stageView.transform, null);
      } else {
        assert.equal(current.runtimeExport.summary.packageId, identity);
        assert.deepEqual(current.stageDisplayState.stageView.transform, savedView);
      }
      record("browser-connected", { label, clients });
      await page.waitForFunction(({ empty, resyncs }) => {
        const canvas = document.querySelector(".browser-source-stage-canvas");
        const stats = window.__w3Stats;
        return canvas && stats && stats.emptyResync >= resyncs &&
          (empty ? stats.empty > 0 : stats.loaded > 0) &&
          canvas.parentElement.dataset.browserSourceStageRenderStatus === (empty ? "idle" : "rendering") &&
          getComputedStyle(canvas).visibility === (empty ? "hidden" : "visible");
      }, { empty, resyncs }, { timeout: 15000 });
      const ws = await page.evaluate(() => window.__w3Stats);
      assert.equal(ws.invalid, 0);
      if (resyncs) {
        assert.equal(ws.loaded, 0);
        assert.equal(ws.opened, resyncs);
        assert.equal(ws.closed, resyncs - 1);
      }
      const png = await page.screenshot({ type: "png", omitBackground: true });
      writeFileSync(join(receiver.directory, step + ".png"), png, { flag: "wx" });
      const stats = browserPixels(png, size, empty);
      record("browser-image", { label, ws, ...stats });
    }

    step = "open-browser";
    await original.goto(address);
    await shot(original, "before", false, 1);
    await receiver.capture("before", size);
    step = "select-3d";
    await select3d();
    await shot(original, "switch", true, 1);
    await ready("spout2", true);
    await receiver.capture("unity", size);

    step = "new-tab";
    const other = await context.newPage();
    await other.goto(address);
    await shot(other, "new", true, 2, 1);
    await other.reload();
    await shot(other, "reload", true, 2, 1);
    await other.evaluate(() => window.__w3Disconnect());
    await shot(other, "reconnect", true, 2, 2);
    await other.close();
    step = "select-2d";
    await select2d();
    await shot(original, "returned", false, 1);
    assert.equal(navigations, 1);
    const ws = await original.evaluate(() => window.__w3Stats);
    assert(ws.opened === 1 && ws.closed === 0 && ws.loaded >= 2 && ws.empty > 0);
    await ready("spout2", true);
    await receiver.capture("returned", size);
    step = "stop-outputs";
    await toggle("spout2", false);
    await receiver.expectAbsent("final-off");
    await toggle("browser", false);
    await original.waitForFunction(() => window.__w3Stats.closed > 0 &&
      document.querySelector(".browser-source-stage-shell")?.dataset.browserSourceStageRenderStatus !== "rendering");
    const off = await readBrowser();
    assert(off.browserSourceUrl === null && off.port === null && off.connectedClientCount === 0);
    step = "compare";
    const { differences } = verifyImages(receiver.directory, name, size);
    record("outputs-verified", { navigations, differences, receiver: basename(receiver.directory) });
  } catch (error) {
    if (observed) {
      const view = await observed.evaluate(() => {
        const canvas = document.querySelector(".browser-source-stage-canvas");
        const gl = canvas?.getContext("webgl2");
        const debug = gl?.getExtension("WEBGL_debug_renderer_info");
        return {
          ws: window.__w3Stats, render: canvas?.parentElement.dataset.browserSourceStageRenderStatus,
          css: canvas && getComputedStyle(canvas).visibility,
          gl: Boolean(gl), lost: gl?.isContextLost(),
          hardware: debug && /D3D11|Direct3D11/i.test(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL))
        };
      }).catch(() => null);
      const state = await readBrowser().catch(() => null);
      const d = state?.latestRendererDiagnostics;
      const diag = state?.requestDiagnostics;
      record("browser-diagnostics", {
        step, errors, warnings, view,
        clients: state?.connectedClientCount, stage: diag?.lastStageRequest?.statusCode,
        asset: diag?.lastAssetRequest?.statusCode, rejected: diag?.lastWsUpgradeRejected?.reason,
        client: state?.latestClientDiagnostic?.event, loaded: d?.runtimeExportLoaded, render: d?.renderStatus,
        webgl: d?.webgl2Available, failure: d?.message?.match(/WebGL2|payload|ignored|texture|shader|context|unsupported|invalid|canvas|base64|allocation/gi)
      });
    }
    // Playwright navigation errors can include the full tokenized URL.
    const reason = error?.code === "ERR_ASSERTION" && !error.generatedMessage ? error.message : error?.name;
    throw Error("Output validation failed during " + step + " (" + String(reason).replace(/(?:https?|wss?):[^\s]+|token=[^\s]+/gi, "[redacted]") + ")");
  } finally {
    await chromium?.close();
  }
}
