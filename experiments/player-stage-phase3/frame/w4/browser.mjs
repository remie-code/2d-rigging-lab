import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { validateSender } from "../receiver/check.mjs";
import { browserPixels } from "../w3/evidence.mjs";
import { checkAddress, observeSocket } from "../w3/verify-outputs.mjs";
import { checkDirectory, size } from "./check.mjs";

const require = createRequire(new URL("../../../../apps/editor/package.json", import.meta.url));

// Playwright exceptions can include the token in the address. Keep only our step.
async function guard(step, action) {
  try { return await action(); }
  catch (error) { throw Error("Browser check failed at " + step + (error?.name === "TimeoutError" ? " (timeout)" : "")); }
}

export async function openBrowser({ control, name, record, directory }) {
  validateSender(name);
  checkDirectory(directory);
  const status = () => control.evaluate(() => window.runtimePlayer.browserSource.getStatus());

  async function waitForState(empty, clients) {
    const deadline = Date.now() + 30000;
    do {
      const state = await status();
      if (state.connectedClientCount === clients && state.runtimeExport.loaded === !empty) return state;
      await delay(100);
    } while (Date.now() < deadline);
    throw Error("Browser state did not settle");
  }

  let browser;
  async function start() {
    const outputs = await control.evaluate(() => window.runtimePlayer.outputs.getStatus());
    assert.equal(outputs.senderName, name);
    assert.equal(outputs.browser.state, "running");
    const initial = await waitForState(false, 0);
    const address = checkAddress(initial);
    const { frame, stageView } = initial.stageDisplayState;
    assert.deepEqual([frame.pixelWidth, frame.pixelHeight], [size.width, size.height]);
    assert.deepEqual(frame, outputs.frame);
    assert(stageView.transform);
    const packageId = initial.runtimeExport.summary.packageId;
    assert(packageId);

    browser = await require("@playwright/test").chromium.launch({
      channel: "chromium", headless: true, args: ["--enable-webgl", "--use-angle=d3d11"]
    });
    const context = await browser.newContext({ viewport: size, deviceScaleFactor: 1 });
    await context.addInitScript(observeSocket);
    let errors = 0, navigations = 0;
    context.on("weberror", () => errors++);
    const original = await context.newPage();
    original.on("framenavigated", f => { if (f === original.mainFrame()) navigations++; });
    await original.goto(address);

    async function shot(page, label, empty, resyncs = 0) {
      await page.bringToFront();
      await page.waitForFunction(({ empty, resyncs }) => {
        const canvas = document.querySelector(".browser-source-stage-canvas");
        const stats = window.__w3Stats;
        return canvas && stats && stats.emptyResync >= resyncs &&
          (empty ? stats.empty > 0 : stats.loaded > 0) &&
          canvas.parentElement.dataset.browserSourceStageRenderStatus === (empty ? "idle" : "rendering") &&
          getComputedStyle(canvas).visibility === (empty ? "hidden" : "visible");
      }, { empty, resyncs }, { timeout: 20000 });

      const current = await waitForState(empty, page === original ? 1 : 2);
      assert.deepEqual(current.stageDisplayState.frame, frame);
      assert(address === current.browserSourceUrl && address === page.url());
      if (empty) {
        assert.equal(current.runtimeExport.summary, null);
        assert.equal(current.latestFrame, null);
        assert.equal(current.stageDisplayState.stageView.transform, null);
      } else {
        assert.equal(current.runtimeExport.summary.packageId, packageId);
        assert.deepEqual(current.stageDisplayState.stageView.transform, stageView.transform);
      }
      const png = await page.screenshot({ type: "png", omitBackground: true });
      const utcMs = Date.now();
      const ws = await page.evaluate(() => window.__w3Stats);
      const pixels = browserPixels(png, size, empty);
      const row = { label, name, utcMs, navigations, errors, ws, pixels, sameAddress: true };
      appendFileSync(join(directory, "browser-" + label + ".png"), png, { flag: "wx" });
      appendFileSync(join(directory, "browser.jsonl"), JSON.stringify(row) + "\n");
      record("browser-image", row);
    }

    return {
      async capture(label, { empty, reconnect = false }) {
        assert(["before", "unity", "returned"].includes(label));
        assert.equal(empty, label === "unity");
        assert.equal(reconnect, empty);
        await guard(label, () => shot(original, label, empty));
        if (!reconnect) return;
        const other = await context.newPage();
        try {
          await guard("new", async () => {
            await other.goto(address);
            await shot(other, "new", true, 1);
          });
          await guard("reload", async () => {
            await other.reload();
            await shot(other, "reload", true, 1);
          });
          await guard("reconnect", async () => {
            await other.evaluate(() => window.__w3Disconnect());
            await shot(other, "reconnect", true, 2);
          });
        } finally { await other.close(); }
      },
      stop: () => browser.close()
    };
  }
  try { return await guard("open", start); }
  catch (error) {
    await browser?.close();
    throw error;
  }
}
