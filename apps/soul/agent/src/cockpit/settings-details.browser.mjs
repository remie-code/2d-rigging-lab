// Run explicitly with Node and the editor workspace's Playwright Chromium.
// Every URL is intercepted. No server, profile or live settings are used.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = new URL("../../../../../", import.meta.url);
const { chromium, expect } = createRequire(new URL("apps/editor/package.json", root))("@playwright/test");
const output = new URL("tmp/cockpit-settings-wave-2f-details/", root);
await mkdir(output, { recursive: true });
const fixture = `<!doctype html><html lang="ja"><meta charset="utf-8"><div id="root"></div><script type="module">
import { App } from "./ui/app.mjs";
import { h, render } from "./vendor/htm.preact.standalone.mjs";
import { CockpitSettingsModal } from "./ui/settings-drawer.mjs";
import { injectStyles } from "./ui/styles.mjs";
import { Feed } from "./ui/feed.mjs";
import { createSettingsNotifications } from "./ui/settings/notifications.mjs";
injectStyles(document);
const notifications = createSettingsNotifications();
window.errors = () => notifications.getSnapshot().records;
const role = { id: "trial", brain: "mock", displayName: "Trial" };
const settings = { role: { ...role, roles: [role] } };
const fetchImpl = async (path, init) => init?.method
  ? Response.json({ error: "private" }, { status: 503 })
  : Response.json({ ok: true, roleId: role.id, instruction: "initial", revision: 1, isOverride: false });
if (location.search) {
  class FakeSource extends EventTarget {
    constructor() { super(); window.source = this; }
    close() {}
  }
  render(h(App, {
    eventSourceImpl: FakeSource,
    fetchImpl: async path => path === "/api/stream/start"
      ? Response.json({ error: "mock failure" }, { status: 409 })
      : Response.json({ stream: { phase: "closed" } })
  }), document.querySelector("#root"));
} else render(h(CockpitSettingsModal, {
  open: true, settings, notifications, fetchImpl, applySnapshot() {},
  logSlot: (active, onReturnFromDetails) => h(Feed, { active, notifications, onReturnFromDetails, rows: [], discarded: 0 })
}), document.querySelector("#root"));
</script>`;

async function verify(browser, width, height) {
  const page = await browser.newPage({ viewport: { width, height }, serviceWorkers: "block" });
  const errors = [];
  page.on("pageerror", error => { errors.push(error.message); console.error(error); });
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === "http://cockpit.invalid") {
      if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: fixture });
      if (/^\/(ui|vendor|view-logic)\/[\w./-]+\.mjs$/.test(url.pathname)) {
        return readFile(new URL("." + url.pathname, import.meta.url))
          .then(body => route.fulfill({ contentType: "text/javascript", body }));
      }
    }
    console.error(url.href); errors.push(url.href);
    return route.abort();
  });
  page.setDefaultTimeout(4000);
  await page.goto("http://cockpit.invalid/");
  const find = selector => page.locator(selector);
  const shot = name => page.screenshot({ path: fileURLToPath(new URL(width + "-" + name + ".png", output)) });
  await expect(page.getByRole("button", { name: "設定を閉じる" })).toHaveText("閉じる");
  await find("#cockpit-settings-tab-role").click();
  await find(".conversation-instruction-open").click();
  const input = find("#conversation-instruction-body");
  await expect(input).toHaveValue("initial");
  await input.fill("unsaved");
  await find(".conversation-instruction-save").click();
  await expect(find(".settings-notice")).toBeVisible();
  await input.focus();
  await input.evaluate(el => el.setSelectionRange(1, 4));
  await find(".settings-notice button").first().click();
  await expect(find(".feed-return")).toBeVisible();
  await expect(find(".feed-scroll")).toContainText("HTTP 503");
  await expect(find(".cockpit-settings-dirty-warning")).toHaveCount(0);
  await shot("details");
  await find(".feed-return").click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("unsaved");
  assert.deepEqual(await input.evaluate(el => [el.selectionStart, el.selectionEnd]), [1, 4]);
  const records = await page.evaluate(() => window.errors());
  assert.equal(records.length, 1);
  assert.equal(records[0].operation, "instructionSave");
  assert.equal(records[0].cause, "HTTP 503");
  await shot("return");
  await page.keyboard.press("Escape");
  await expect(find(".cockpit-settings-dirty-warning")).toBeVisible();
  if (width === 1280) {
    await page.goto("http://cockpit.invalid/?app");
    await page.waitForFunction(() => !!window.source);
    await page.evaluate(() => window.source.dispatchEvent(new MessageEvent("chatDiagnostic", {
      data: JSON.stringify({ kind: "network", attempt: 3, delayMs: 1234 })
    })));
    await find(".prestream-start").first().click();
    await expect(find(".prestream-error")).toBeVisible();
    await find(".prestream-open").click();
    await find("#cockpit-settings-tab-log").click();
    await expect(find(".feed-scroll button")).toHaveCount(2);
    await find(".feed-scroll button").filter({ hasText: "配信開始" }).click();
    await expect(find(".feed-scroll")).toContainText("HTTP 409");
    await find(".feed-scroll button").filter({ hasText: "チャット取得" }).click();
    await expect(find(".feed-scroll")).toContainText("1234 ms");
    await expect(find(".feed-scroll .ghost")).toHaveCount(0);
    await shot("app");
  }
  assert.deepEqual(errors, []);
  await page.close();
}

// Windows Chromium may also write debug.log relative to its inherited cwd.
process.chdir(fileURLToPath(output));
const logPath = fileURLToPath(new URL("chromium.log", output));
const browser = await chromium.launch({
  args: ["--log-file=" + logPath],
  env: { ...process.env, CHROME_LOG_FILE: logPath }
});
try {
  await verify(browser, 1280, 800);
  await verify(browser, 360, 640);
  await verify(browser, 320, 480);
} finally {
  await browser.close();
}
