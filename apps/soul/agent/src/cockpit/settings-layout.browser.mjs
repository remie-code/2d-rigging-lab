// Run explicitly with Node and the editor workspace's Playwright Chromium.
// Every URL is intercepted. No server, profile or live settings are used.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = new URL("../../../../../", import.meta.url);
const { chromium, expect } = createRequire(new URL("apps/editor/package.json", root))("@playwright/test");
const output = new URL("tmp/cockpit-settings-wave-1a/", root);
await mkdir(output, { recursive: true });
const fixture = `<!doctype html><html lang="ja"><meta charset="utf-8"><div id="root"></div><script type="module">
import { h, render, useState } from "./vendor/htm.preact.standalone.mjs";
import { CockpitSettingsModal } from "./ui/settings-drawer.mjs";
import { injectStyles } from "./ui/styles.mjs";
import { SettingsNotifications, createSettingsNotifications } from "./ui/settings/notifications.mjs";
injectStyles(document);
const notifications = createSettingsNotifications();
const notificationSlot = innerWidth === 320 ? h(SettingsNotifications, { notifications }) : null;
const windows = ["甲", "乙"].map(end => ({ title: "長い窓名".repeat(14) + "abc".repeat(13) + end, processName: "mock" }));
const fetchImpl = async path => Response.json(path === "/api/windows" ? { windows } : {});
const settings = { visionTarget: windows[0] };
function Harness() {
  const [open, setOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  window.markDirty = () => setDirty(true);
  return [h("button", { id: "gear", onClick: () => setOpen(true) }, "設定"),
    h(CockpitSettingsModal, { open, settings, fetchImpl, dirty, notificationSlot, discordAvailable: true,
      onClose: () => setOpen(false), onDiscardDraft: () => setDirty(false), applySnapshot() {} })];
}
render(h(Harness), document.querySelector("#root"));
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
  const press = key => page.keyboard.press(key);
  await find("#gear").click();
  const close = find(".cockpit-settings-close");
  await expect(close).toBeFocused();
  const bounds = () => find('[role=dialog], .cockpit-settings-head, [role=tab]').evaluateAll(nodes =>
    nodes.map(node => node.getBoundingClientRect().toJSON()));
  const initial = await bounds();
  assert.equal(initial.length, 8);
  await expect(find(".settings-notices")).toHaveCount(width === 320 ? 1 : 0);
  if (width === 320) assert.equal((await find(".settings-notices").boundingBox()).height, 42);
  async function stable() {
    assert.deepEqual(await bounds(), initial);
    assert.deepEqual(await find("html, [role=dialog], [role=tabpanel]:visible").evaluateAll(nodes =>
      nodes.filter(node => node.scrollWidth > node.clientWidth).map(node => node.id || node.tagName)), []);
  }
  await press("Shift+Tab");
  await expect(find('[role=tabpanel] :focus')).toBeVisible();
  await press("Tab");
  await expect(close).toBeFocused();
  const select = find("#vision-target-select");
  const action = find(".btn-vision-target-set");
  await expect(select.locator("option")).toHaveCount(2);
  await select.scrollIntoViewIfNeeded();
  const before = await action.boundingBox();
  if (width > 720) assert.ok(Math.abs(before.y - (await select.boundingBox()).y) < 6);
  await shot("prepare");
  await select.hover();
  await expect(find(".settings-select-preview:popover-open")).toHaveAttribute("data-label", /甲/);
  await page.mouse.move(0, 0);
  await select.focus();
  await expect(find(".settings-select-preview:popover-open")).toHaveAttribute("data-label", /甲/);
  await shot("focus");
  await press("Space");
  await expect(find("#vision-target-select:open")).toHaveCount(1);
  for (const option of await select.locator("option").all()) {
    await option.scrollIntoViewIfNeeded();
    assert.ok(await option.evaluate(node => {
      const r = node.getBoundingClientRect();
      return r.left >= 0 && r.right <= innerWidth && r.height > 35 && node.scrollWidth <= node.clientWidth;
    }));
  }
  await shot("options");
  await press("Escape");
  await expect(find("[role=dialog]")).toBeVisible();
  await expect(find("#vision-target-select:open")).toHaveCount(0);
  await expect(select).toHaveValue(/甲$/);
  await press("Space");
  await press("End");
  await press("Enter");
  await expect(select).toHaveValue(/乙$/);
  assert.deepEqual(await action.boundingBox(), before);
  await stable();
  const summary = find(".prepare-more > summary");
  await summary.click();
  await expect(find(".prepare-more[open]")).toBeVisible();
  await stable();
  for (const tab of await find("[role=tab]").all()) {
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    await stable();
  }
  await find("#cockpit-settings-tab-prepare").click();
  await expect(find(".prepare-more[open]")).toBeVisible();
  await summary.click();
  await expect(find(".prepare-more[open]")).toHaveCount(0);
  await page.evaluate(() => window.markDirty());
  await close.click();
  const warning = find(".cockpit-settings-dirty-warning");
  await expect(warning).toBeVisible();
  await stable();
  await shot("dirty");
  await warning.getByText("編集を続ける").click();
  await expect(warning).toBeHidden();
  await expect(select).toHaveValue(/乙$/);
  await expect(close).toBeFocused();
  await press("Escape");
  await warning.getByText("破棄して続ける").click();
  await expect(find("#gear")).toBeFocused();
  assert.deepEqual(errors, []);
  console.log(width, height, initial[0]);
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
