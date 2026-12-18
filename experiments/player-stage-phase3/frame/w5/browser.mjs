import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { validateSender } from "../receiver/check.mjs";
import { checkAddress } from "../w3/verify-outputs.mjs";

const require = createRequire(new URL("../../../../apps/editor/package.json", import.meta.url));

async function until(read, timeout = 20000) {
  const deadline = performance.now() + timeout;
  do {
    const result = await read();
    if (result) return result;
    await delay(200);
  } while (performance.now() < deadline);
  throw Error("Timed out");
}

// Query only the Chromium instance launched for this run. Never search by exe name.
async function processesOf(cdp) {
  const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
  const processes = processInfo.map(({ id, type }) => {
    assert(Number.isSafeInteger(id) && id > 0 && id !== process.pid);
    const kind = type.toLowerCase();
    const role = kind === "browser" ? "main" :
      kind === "gpu" || kind === "renderer" ? kind : "utility";
    return { role: "receiver-browser-" + role, pid: id };
  }).sort((a, b) => a.pid - b.pid);
  assert.equal(new Set(processes.map(p => p.pid)).size, processes.length);
  for (const kind of ["main", "gpu", "renderer"]) {
    assert(processes.some(p => p.role === "receiver-browser-" + kind));
  }
  return processes;
}

async function stableProcesses(cdp) {
  let previous, since;
  return until(async () => {
    const current = await processesOf(cdp);
    const key = JSON.stringify(current);
    if (previous !== key) {
      previous = key;
      since = performance.now();
    }
    return performance.now() - since >= 1500 && current;
  });
}

function exited({ pid }) {
  // Signal 0 only checks existence. Browser.close owns termination.
  try { process.kill(pid, 0); return false; }
  catch (error) {
    if (error.code !== "ESRCH") throw error;
    return true;
  }
}

// Player already samples renderer diagnostics. No per-frame JS, extra WebSocket,
// screenshot or CDP polling in the caller's measurement window.
export async function openTab({ control, record, width, height }) {
  const status = () => control.evaluate(() => window.runtimePlayer.browserSource.getStatus());
  let browser, processes = [], step = "isolation";
  async function shutdown() {
    if (!browser) return;
    await browser.close();
    assert(!browser.isConnected());
    await until(() => processes.every(exited), 10000);
    await until(async () => (await status()).connectedClientCount === 0, 10000);
  }

  try {
    assert.deepEqual([width, height], [1080, 1280]);
    const outputs = await control.evaluate(() => window.runtimePlayer.outputs.getStatus());
    validateSender(outputs.senderName);
    assert(outputs.browser.enabled && outputs.browser.state === "running" && !outputs.frameError);
    const frame = { logicalWidth: 1620, logicalHeight: 1920, pixelWidth: width, pixelHeight: height };
    assert.deepEqual(outputs.frame, frame);
    const initial = await status();
    const address = checkAddress(initial);
    assert(initial.state === "running" && initial.connectedClientCount === 0);
    assert(initial.runtimeExport.loaded && initial.runtimeExport.summary?.packageId);
    assert.deepEqual(initial.stageDisplayState.frame, frame);
    assert(initial.stageDisplayState.stageView.transform);

    step = "launch";
    browser = await require("@playwright/test").chromium.launch({
      channel: "chromium", headless: true, args: ["--enable-webgl", "--use-angle=d3d11"]
    });
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    let errors = 0, navigations = 0;
    context.on("weberror", () => errors++);
    page.on("framenavigated", f => { if (f === page.mainFrame()) navigations++; });
    step = "navigation";
    const response = await page.goto(address);
    assert(response?.ok());

    async function inspect() {
      const current = await status();
      assert(current.browserSourceUrl === address && page.url() === address);
      assert(current.state === "running" && current.connectedClientCount === 1);
      assert.deepEqual(current.runtimeExport, initial.runtimeExport);
      assert.deepEqual(current.stageDisplayState.frame, frame);
      const d = current.latestRendererDiagnostics;
      const m = d?.renderMetrics;
      assert(d?.runtimeExportLoaded && d.renderStatus === "rendering" && d.webgl2Available === "available");
      assert(m?.renderCount > 0 && m.canvasWidth === width && m.canvasHeight === height &&
        m.devicePixelRatio === 1);
      const hardware = await page.evaluate(({ width, height }) => {
        const canvas = document.querySelector(".browser-source-stage-canvas");
        const gl = canvas?.getContext("webgl2");
        const debug = gl?.getExtension("WEBGL_debug_renderer_info");
        if (!debug || gl.isContextLost() || canvas.width !== width || canvas.height !== height ||
            getComputedStyle(canvas).visibility !== "visible" ||
            canvas.parentElement.dataset.browserSourceStageRenderStatus !== "rendering") return false;
        const renderer = gl.getParameter(debug.UNMASKED_RENDERER_WEBGL);
        return /D3D11|Direct3D11/i.test(renderer) && !/SwiftShader|WARP|Microsoft Basic/i.test(renderer);
      }, { width, height });
      assert(hardware && navigations === 1 && errors === 0);
      return { clientId: d.clientId, receivedAtIso: d.receivedAtIso, renderCount: m.renderCount,
        liveFrameMessageCount: m.liveFrameMessageCount, browserRafProbeFrameCount: m.browserRafProbeFrameCount };
    }

    step = "initial renderer diagnostics";
    await until(async () => {
      const s = await status();
      const d = s.latestRendererDiagnostics;
      return s.connectedClientCount === 1 && d?.renderStatus === "rendering" &&
        d.renderMetrics?.renderCount > 0;
    }, 30000);
    step = "Chromium process list";
    const cdp = await browser.newBrowserCDPSession();
    processes = await stableProcesses(cdp);
    step = "WebGL2 D3D11 and size";
    const start = await inspect();
    record("browser-ready", { width, height, d3d11: true, processes, ...start });

    async function finish() {
      let failure;
      try {
        const end = await inspect();
        assert.equal(end.clientId, start.clientId);
        assert(end.renderCount > start.renderCount);
        assert.deepEqual(await processesOf(cdp), processes);
        record("browser-finished", { errors, navigations, ...end });
      } catch {
        failure = Error("Browser measurement validation failed");
      }
      try { await shutdown(); }
      catch { throw Error("Browser shutdown could not be confirmed"); }
      record("browser-closed", { clients: 0, exited: processes.length });
      if (failure) throw failure;
    }
    let closing;
    return { processes, close: () => closing ??= finish() };
  } catch {
    // Playwright errors may contain the tokenized URL; never forward their text.
    try { await shutdown(); }
    catch { throw Error("Browser failed at " + step + " and shutdown could not be confirmed"); }
    throw Error("Browser failed at " + step);
  }
}
