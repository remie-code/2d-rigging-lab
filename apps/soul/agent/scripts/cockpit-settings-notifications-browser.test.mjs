import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";

// Opt in with COCKPIT_TEST_BROWSER set to a Chromium executable. Playwright
// belongs to the editor workspace, not the standalone Soul package.
const executablePath = process.env.COCKPIT_TEST_BROWSER;
test("toast leaves typing, selection, retry and layout intact", { skip: !executablePath }, async t => {
  const require = createRequire(new URL("../../../editor/package.json", import.meta.url));
  const { chromium } = require("@playwright/test");
  const browser = await chromium.launch({ executablePath, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 400 } });
  page.setDefaultTimeout(3000);
  const sources = new Map();
  for (const file of ["vendor/htm.preact.standalone.mjs", "ui/settings/notifications.mjs"]) {
    sources.set("/" + file, await readFile(new URL("../src/cockpit/" + file, import.meta.url), "utf8"));
  }
  await page.route("**/*", route => {
    const path = new URL(route.request().url()).pathname;
    if (sources.has(path)) return route.fulfill({ contentType: "text/javascript", body: sources.get(path) });
    if (path !== "/") return route.abort();
    return route.fulfill({ contentType: "text/html", body: `<!doctype html><meta charset="utf-8">
      <div id="slot"></div><input value="example"><button id="retry">再試行</button>
      <script type="module">
        import { h, render } from "/vendor/htm.preact.standalone.mjs";
        import { createSettingsNotifications, SettingsNotifications } from "/ui/settings/notifications.mjs";
        window.store = createSettingsNotifications();
        window.mount = () => render(h(SettingsNotifications, {
          notifications: store, onDetails: id => window.selected = id
        }), slot);
        window.closeSettings = () => render(null, slot);
        mount();
      </script>` });
  });
  await page.goto("http://127.0.0.1/");
  await page.clock.install();
  const input = page.locator("input");
  const retry = page.locator("#retry");
  const details = page.getByRole("button", { name: "詳細を見る" });
  const before = await retry.boundingBox();
  await input.evaluate(el => { el.focus(); el.setSelectionRange(2, 4); });
  const id = await page.evaluate(() => store.report({ operation: "chatConnect", status: 409 }).id);
  await details.waitFor();
  assert.deepEqual(await retry.boundingBox(), before);
  assert.deepEqual(await input.evaluate(el => [el === document.activeElement, el.selectionStart, el.selectionEnd]),
    [true, 2, 4]);
  await page.keyboard.type("OK");
  assert.equal(await input.inputValue(), "exOKple");
  await details.hover();
  await page.clock.fastForward(8000);
  await details.focus();
  await page.mouse.move(0, 300);
  await page.clock.fastForward(8000);
  await details.press("Enter");
  assert.equal(await page.evaluate(() => window.selected), id);
  await page.evaluate(() => {
    closeSettings();
    store.returnFromDetails();
    store.report({ operation: "memoryRecord" });
    mount();
  });
  await page.getByRole("button", { name: "通知を閉じる" }).click();
  await details.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => store.getSnapshot().records.length), 2);
  assert.deepEqual(await retry.boundingBox(), before);
});
