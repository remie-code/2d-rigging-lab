// Run explicitly with Node and the editor workspace's Playwright Chromium.
// Every URL is intercepted. No server, profile or live settings are used.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = new URL("../../../../../", import.meta.url);
const { chromium, expect } = createRequire(new URL("apps/editor/package.json", root))("@playwright/test");
const output = new URL("tmp/cockpit-settings-wave-3h-retry/", root);
await mkdir(output, { recursive: true });
const fixture = `<!doctype html><html lang="ja"><meta charset="utf-8"><div id="root"></div><script type="module">
import { App } from "./ui/app.mjs";
import { h, render } from "./vendor/htm.preact.standalone.mjs";
import { injectStyles } from "./ui/styles.mjs";
injectStyles(document);
window.copies = [];
Object.defineProperty(navigator, "clipboard", { value: { writeText: text => copies.push(text) } });
window.attempts = [];
class FakeSource extends EventTarget {
  constructor() { super(); window.source = this; }
  close() {}
}
const state = {
  stream: { phase: "closed" }, chat: { connected: false },
  transcripts: [{ seq: 1, speaker: "you", text: "通常の発話", appendedAtMs: Date.now() }]
};
async function fetchImpl(path, init) {
  const { source } = JSON.parse(init?.body || "{}");
  if (path === "/api/chat/source") state.chat.source = source;
  if (path === "/api/chat/connect") {
    attempts.push(source);
    if (attempts.length !== 2) return Response.json({ error: "private-response" }, { status: attempts.length === 1 ? 400 : 503 });
    state.chat = { connected: true, state: "live", source };
  }
  return Response.json(state);
}
render(h(App, { eventSourceImpl: FakeSource, fetchImpl }), document.querySelector("#root"));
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
  await page.waitForFunction(() => !!window.source);
  await find(".prestream-open").click();
  const input = find("#chat-source");
  const connect = find(".btn-chat-connect");
  const notice = find(".settings-notice");
  const selected = find('.feed-failure[aria-current="true"]');
  const original = "https://youtube.com/live/private-input";
  const corrected = "https://youtube.com/live/corrected";
  await input.fill(original);
  await connect.click();
  await expect(notice).toBeVisible();
  await expect(connect).toBeFocused();
  await notice.getByText("詳細を見る").click();
  await expect(selected).toBeInViewport();
  await expect(selected).toContainText("HTTP 400");
  await expect(selected).not.toContainText("private-");
  await selected.getByText("詳細をコピー").click();
  await expect(selected).toContainText("コピーしました");
  const copies = await page.evaluate(() => window.copies);
  assert.equal(copies.length, 1);
  assert.match(copies[0], /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z \/ YouTube 接続 \/ HTTP 400$/);
  await shot("details");
  await find(".feed-return").click();
  await expect(connect).toBeFocused();
  await expect(input).toHaveValue(original);
  await input.fill(corrected);
  await connect.click();
  await expect(find(".btn-chat-disconnect")).toBeEnabled();
  assert.deepEqual(await page.evaluate(() => window.attempts), [original, corrected]);
  await shot("retry");

  // Let a different failure expire without opening or dismissing its toast.
  await connect.click();
  await expect(notice).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(notice).toHaveCount(0, { timeout: 10000 });
  await find("#cockpit-settings-tab-log").click();
  const filter = find(".feed-tools").getByText("エラーのみ");
  await expect(find(".feed-scroll")).toContainText("通常の発話");
  await filter.click();
  await expect(find(".feed-scroll")).not.toContainText("通常の発話");
  const failures = find(".feed-failure");
  await expect(failures).toHaveCount(2);
  await failures.last().getByText("YouTube 接続").click();
  await expect(selected).toContainText("HTTP 503");
  await shot("expired");
  await find(".feed-return").click();
  await filter.click();
  await expect(find(".feed-scroll")).toContainText("通常の発話");
  await expect(find(".feed-live")).toBeVisible();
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
} finally {
  await browser.close();
}
