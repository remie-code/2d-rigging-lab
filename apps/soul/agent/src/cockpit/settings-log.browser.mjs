// Run explicitly with Node and the editor workspace's Playwright Chromium.
// Every URL is intercepted. No server, profile or live settings are used.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = new URL("../../../../../", import.meta.url);
const { chromium, expect } = createRequire(new URL("apps/editor/package.json", root))("@playwright/test");
const output = new URL("tmp/cockpit-settings-wave-2f-log/", root);
await mkdir(output, { recursive: true });
const fixture = `<!doctype html><html lang="ja"><meta charset="utf-8"><div id="root"></div><script type="module">
import { h, render, useState } from "./vendor/htm.preact.standalone.mjs";
import { LogTab } from "./ui/settings/log.mjs";
import { Feed } from "./ui/feed.mjs";
import { feedAfterSseEvent, emptyFeed } from "./ui/rows.mjs";
import { injectStyles } from "./ui/styles.mjs";
import { createSettingsNotifications } from "./ui/settings/notifications.mjs";
injectStyles(document);
const notifications = createSettingsNotifications();
const now = Date.now();
let feed = emptyFeed();
function add(name, data) {
  feed = feedAfterSseEvent(feed, name, data, now);
}
for (let i = 0; i < 55; i++) {
  add("transcript", { speaker: i % 2 ? "you" : "soul", text: "会話 " + i, latencyMs: 460 });
}
add("selfFire", {kind:"speak-now-judgment", error:"PRIVATE"});
add("selfFire", {kind:"comment-judgment", error:"PRIVATE"});
add("diagnostic", {type:"fireError", status:401, message:"PRIVATE"});
add("selfFire", {kind:"recall-step", judgeFailed:true, request:"PRIVATE"});
notifications.reportChatDiagnostic({kind:"network", attempt:3, delayMs:500});
const record = notifications.report({operation:"chatConnect", status:429, code:"PRIVATE", silent:true});
window.details = () => notifications.showDetails(record.id);
window.copies = [];
Object.defineProperty(navigator,"clipboard",{value:{writeText:t=>window.copies.push(t)}});
function Harness() {
  const [rows,setRows] = useState(feed.rows);
  const canvas = document.createElement("canvas");
  canvas.width = 160;
  canvas.height = 90;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#354559";
  ctx.fillRect(0,0,160,90);
  ctx.fillStyle = "#72d4ba";
  ctx.fillRect(22,18,116,54);
  const jpegBase64 = canvas.toDataURL("image/jpeg").split(",")[1];
  window.long = () => {
    add("transcript",{speaker:"you",text:"LONG".repeat(150)});
    add("visionCaptured",{title:"Game".repeat(40), width:160, height:90, elapsedMs:83,frames:[-600,-400,-200,0].map(offsetMs=>({offsetMs,jpegBase64}))});
    setRows(feed.rows);
  };
  return h("div",{class:"cockpit-settings-backdrop"},h("div",{class:"cockpit-settings-modal"},
    h("h2",null,"準備・設定　ログ"),
    h(LogTab,{activeCategory:"log",open:true,onReturnFromDetails:notifications.returnFromDetails,
      logSlot:(active,onReturnFromDetails)=>h(Feed,{rows,active,notifications,onReturnFromDetails,
        discarded:0,uptimeText:"01:23:46",usageNote:"直近の推論　入力 8,240　出力 96 トークン"})})));
}
render(h(Harness), document.querySelector("#root"));</script>`;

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
  const log = find(".feed-scroll");
  const bottom = () => log.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight);
  const top = () => log.evaluate(el => el.scrollTop);
  const checkWidth = async () => assert.ok(await log.evaluate(el => el.scrollWidth <= el.clientWidth));
  await expect.poll(bottom).toBeLessThan(2);
  await shot("normal");
  await page.evaluate(() => window.details());
  await expect(find(".feed-detail")).toContainText("HTTP 429");
  await find(".feed-return").click();
  await expect.poll(bottom).toBeLessThan(2);
  await page.evaluate(() => window.long());
  await expect(find(".vision-frame")).toHaveCount(4);
  await checkWidth();
  await expect.poll(() => find(".vision-frame img").evaluateAll(images => images.every(img => img.naturalWidth > 0))).toBe(true);
  await expect.poll(bottom).toBeLessThan(2);
  await shot("long");
  await log.evaluate(el => { el.scrollTop = 145; });
  await expect(find(".jump-to-latest")).toBeVisible();
  const initial = await top();
  await page.evaluate(() => window.details());
  await expect(find(".feed-failure[aria-current=true]")).toBeInViewport();
  await shot("failure");
  await find(".feed-detail button").click();
  await page.evaluate(() => window.long());
  await expect(find(".feed-failure[aria-current=true]")).toBeInViewport();
  await find(".feed-return").click();
  await expect.poll(top).toBe(initial);
  await find(".feed-tools [aria-pressed]").click();
  await expect(find(".feed-scroll .row")).toHaveCount(6);
  await expect(log).not.toContainText("会話 1");
  await find(".feed-failure").nth(2).locator("button").click();
  await find(".feed-detail button").click();
  const copies = await page.evaluate(() => window.copies);
  assert.match(copies[0], /HTTP 429/);
  assert.match(copies[1], /HTTP 401/);
  assert.doesNotMatch(copies.join(""), /PRIVATE/);
  await checkWidth();
  await find(".cockpit-settings-modal").evaluate(dialog => {
    dialog.addEventListener("keydown", event => {
      if (event.key === "Escape") dialog.dataset.escape = "received";
    });
  });
  await find(".feed-return").press("Enter");
  await expect(find(".feed-tools [aria-pressed]")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(find(".cockpit-settings-modal")).toHaveAttribute("data-escape", "received");
  await find(".feed-tools [aria-pressed]").click();
  await expect.poll(top).toBe(initial);
  await find(".jump-to-latest").click();
  await expect.poll(bottom).toBeLessThan(2);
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
