// Run explicitly with Node and the editor workspace's Playwright Chromium.
// Every URL is intercepted. No server, profile or live settings are used.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = new URL("../../../../../", import.meta.url);
const { chromium, expect } = createRequire(new URL("apps/editor/package.json", root))("@playwright/test");
const output = new URL("tmp/cockpit-settings-wave-2e/", root);
await mkdir(output, { recursive: true });
const fixture = `<!doctype html><html lang="ja"><meta charset="utf-8"><div id="root"></div><script type="module">
import { h, render, useState } from "./vendor/htm.preact.standalone.mjs";
import { CockpitSettingsModal } from "./ui/settings-drawer.mjs";
import { injectStyles } from "./ui/styles.mjs";
import { SettingsNotifications, createSettingsNotifications } from "./ui/settings/notifications.mjs";
injectStyles(document);
const store = createSettingsNotifications();
const notifications = { ...store, report(input) { window.reported = input; return store.report(input); } };
import { DrivePanel } from "./ui/control-bar.mjs";
window.notifications = notifications;
const stream = { phase: "open" };
const memory = { roleId:"test", roleName:"チャッピー", dir:"memories/test/", lastRecordAtMs:null };
const fetchImpl = async (path, init) => {
  if (!init?.body) return Response.json({});
  window.last = [path, JSON.parse(init.body)];
  if (window.defer) {
    window.posts++;
    await new Promise(resolve => window.finish = resolve);
  }
  if (window.refusal) return Response.json(window.refusal.body, {status:window.refusal.status});
  if (window.fail) return Response.json({ error:"secret", reason:"busy", fired:false }, {status:409});
  if (path === "/api/memory-record") return Response.json({ memory:{ ...memory,lastRecordAtMs:100000 } });
  return Response.json({ selfFire:{ enabled:true }, fired:true });
};
function Harness() {
  const [settings, set] = useState({ stream, memory, selfFire:{enabled:false}, bargeIn:{enabled:true} });
  const [fireNote, setFireNote] = useState("");
  const applySnapshot = patch => set(prev => ({...prev,...patch}));
  window.patch = applySnapshot;
  const driveSlot = h(DrivePanel,{ ...settings, setSoul(){}, fireNote, setFireNote, applySnapshot, fetchImpl, notifications });
  return h(CockpitSettingsModal, { open:true, settings, driveSlot, notifications, fetchImpl, applySnapshot, onClose(){} });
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
  await find("#cockpit-settings-tab-drive").click();
  const fire = find(".drive-actions .btn-fire");
  const toggle = find(".drive-panel .self-fire-toggle");
  await toggle.click();
  await expect(toggle).toBeChecked();
  assert.deepEqual(await page.evaluate(() => window.last), ["/api/self-fire", {enabled:true}]);
  await fire.click();
  assert.deepEqual(await page.evaluate(() => window.last), ["/api/fire", {}]);
  await shot("drive");
  // Compare positions within the panel even when Playwright scrolls a button into view.
  const position = locator => locator.evaluate(el => {
    const panel = el.closest("[role=tabpanel]");
    const rect = el.getBoundingClientRect();
    return [rect.x, rect.y + panel.scrollTop, rect.width, rect.height];
  });
  const start = await position(fire);
  await page.evaluate(() => window.fail = true);
  await toggle.click();
  await expect(toggle).toBeChecked();
  const barge = find(".drive-panel .barge-in-toggle");
  await barge.click();
  await expect(barge).toBeChecked();
  await find(".drive-actions .btn-vision-fire").click();
  assert.deepEqual(await page.evaluate(() => window.last), ["/api/vision-fire", {}]);
  await expect(find(".drive-panel .fire-note")).toContainText("処理中");
  assert.deepEqual(await position(fire), start);
  await shot("drive-failure");
  await page.evaluate(() => window.patch({ soul:"thinking" }));
  await expect(fire).toBeDisabled();
  for (const connection of ["outside", "joining"]) {
    await page.evaluate(connection => window.patch({ soul:"idle",stream:{phase:"open", experience:"discord", connection} }), connection);
    await expect(fire).toBeDisabled();
  }
  await page.evaluate(() => window.patch({ soul:"idle",stream:{phase:"closed"} }));
  await expect(fire).toBeDisabled();
  await find("#cockpit-settings-tab-memory").click();
  const record = find(".btn-memory-record");
  await expect(record).toBeDisabled();
  await page.evaluate(() => window.patch({stream:{phase:"open"}}));
  const before = await position(record);
  await record.click();
  await expect(find(".memory-data [role=status]")).toHaveText("記録に失敗しました");
  assert.deepEqual(await position(record), before);
  await shot("memory-failure");
  const records = await page.evaluate(() => window.notifications.getSnapshot().records);
  assert.deepEqual(records.map(r => r.operation).sort(), ["bargeIn", "fireVision", "memoryRecord", "selfFire"]);
  assert.ok(!JSON.stringify(records).includes("secret"));
  await page.evaluate(() => window.fail = false);
  await record.click();
  await expect(find(".memory-data [role=status]")).toHaveText("記録済み");
  await page.evaluate(() => window.notifications.dismiss());
  await shot("memory");
  await record.click();
  await expect(find(".memory-data [role=status]")).toContainText("確認できませんでした");
  await page.evaluate(() => window.patch({ memory:{ roleName:"長い名前".repeat(100), dir:"path/".repeat(200), recording:true }}));
  await expect(record).toBeDisabled();
  await shot("memory-long");
  assert.equal(await find("#cockpit-settings-panel-memory").evaluate(el => el.scrollWidth > el.clientWidth),false);
  await page.evaluate(() => window.patch({memory:{available:false}}));
  await expect(record).toBeDisabled();
  await expect(find(".memory-data [role=status]")).toHaveText("利用不可");
  await page.evaluate(() => window.patch({memory:{roleId:"test", lastRecordAtMs:100000}}));
  async function checkFocus(control, tab) {
    for (const [fail, move] of [[false,false],[true,false],[false,true]]) {
      await page.evaluate(fail => { Object.assign(window, {fail, defer:true, posts:0, finish:null}); }, fail);
      await control.click();
      await expect(control).toHaveAttribute("aria-disabled", "true");
      await control.evaluate(el => el.click());
      await expect(control).toBeFocused();
      if (move) await tab.focus();
      await page.evaluate(() => window.finish());
      await expect(control).toBeEnabled();
      await expect(move ? tab : control).toBeFocused();
      assert.equal(await page.evaluate(() => window.posts), 1);
    }
  }
  await checkFocus(record, find("#cockpit-settings-tab-memory"));
  const drive = find("#cockpit-settings-tab-drive");
  await drive.click();
  for (const control of [toggle, barge, fire, find(".drive-actions .btn-vision-fire")]) {
    await checkFocus(control, drive);
  }
  await page.evaluate(() => {
    window.defer = false;
  });
  for (const [status, body] of [[503,{ error:"fire not available" }],[200,{ fired:false, reason:"empty-window" }]]) {
    await page.evaluate(refusal => window.refusal = refusal, {status, body});
    await fire.click();
    await expect(fire).toBeEnabled();
    assert.deepEqual(await page.evaluate(() => window.reported), {operation:"fire", status, code:body.reason ?? body.error});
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
