// Run with Node and the editor workspace's Playwright Chromium. Synthetic SSE and HTTP only.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = new URL("../../../../../", import.meta.url);
const { chromium, expect } = createRequire(new URL("apps/editor/package.json", root))("@playwright/test");
const output = new URL("tmp/cockpit-short-memory/", root);
await mkdir(output, { recursive: true });
process.chdir(fileURLToPath(output));
const fixture = `<!doctype html><html lang="ja"><meta charset="utf-8"><div id="app"></div><script type="module">
import { App } from "./ui/app.mjs";
import { h, render } from "./vendor/htm.preact.standalone.mjs";
import { injectStyles } from "./ui/styles.mjs";
injectStyles(document);
class Source extends EventTarget {
  constructor() { super(); window.source = this; }
  close() {}
}
window.emit = (name, value) => source.dispatchEvent(new MessageEvent(name, { data: JSON.stringify(value) }));
window.state = ({roleId = "trial", phase = "closed", long = false, status = "saved"} = {}) => ({
  stream: {phase}, role: {id:roleId, displayName:"Trial", roles:[]},
  memory: {roleId, roleName:"試験".repeat(long ? 500 : 1), dir:"trial/".repeat(long ? 500 : 1),
    shortTerm: {roleId, status, failure:status === "failed" ? "final" : null,
      savedAtMs: status === "empty" ? null : 1760000000000, trigger: status === "empty" ? null : "checkpoint"}}
});
window.requests = [];
async function fetchImpl(path, init) {
  if (path === "/api/short-term-memory/reset") {
    requests.push([init.method, JSON.parse(init.body)]);
    if (requests.length === 1) return Response.json({error:"PRIVATE".repeat(1000)}, {status:409});
    emit("state", state({status:"empty"}));
    emit("diagnostic", {type:"shortTermMemory",kind:"reset",phase:"reset"});
    return Response.json({ok:true});
  }
  return Response.json(state());
}
render(h(App, {eventSourceImpl: Source, fetchImpl}), document.querySelector("#app"));
</script>`;

async function verify(browser, width, height) {
  const page = await browser.newPage({viewport:{width,height}, serviceWorkers:"block"});
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin === "http://cockpit.invalid") {
      if (url.pathname === "/") return route.fulfill({contentType:"text/html",body:fixture});
      if (/^\/(ui|vendor|view-logic)\/[\w./-]+\.mjs$/.test(url.pathname)) {
        const body = await readFile(new URL("." + url.pathname, import.meta.url));
        return route.fulfill({contentType:"text/javascript",body});
      }
    }
    errors.push(url.href);
    return route.abort();
  });
  page.setDefaultTimeout(4000);
  await page.goto("http://cockpit.invalid/");
  await page.waitForFunction(() => !!window.source);
  const find = selector => page.locator(selector);
  const update = patch => page.evaluate(p => window.emit("state", window.state(p)), patch);
  const reset = find(".btn-memory-reset");
  const confirm = find(".btn-memory-confirm");
  const panel = find("#cockpit-settings-panel-memory");
  const bounds = () => Promise.all([reset, find(".btn-memory-record"), panel].map(el => el.boundingBox()));
  // 通常画面では設定を一度も開かなくても通知と詳細に到達できる。
  const controls = () => find(".cockpit > :not(.cockpit-settings-backdrop) button:visible:not(.settings-notice button)")
    .evaluateAll(nodes => nodes.map(el => el.getBoundingClientRect().toJSON()));
  for (const [phase, action, venue] of [["restore","復元","open"],["checkpoint","途中保存","open"],["final","最終保存","closed"]]) {
    await update({phase:venue});
    await expect(find(".prestream-start")).toHaveCount(venue === "closed" ? 1 : 0);
    const buttons = await controls();
    await page.evaluate(phase => window.emit("diagnostic", {type:"shortTermMemory", kind:"failed", phase}), phase);
    const toast = find(".glance-main .settings-notice");
    await expect(toast).toContainText("短期記憶の" + action + "に失敗");
    await expect(toast).toBeInViewport({ratio:1});
    assert.deepEqual(await controls(), buttons);
    const box = await toast.boundingBox();
    for (const rect of buttons) assert.ok(rect.bottom <= box.y || rect.top >= box.y + box.height ||
      rect.right <= box.x || rect.left >= box.x + box.width);
    await toast.getByText("詳細を見る").click();
    await expect(find(".feed-failure[aria-current=true] .feed-detail")).toContainText("短期記憶の" + action);
    await expect(find(".feed-failure").filter({hasText:"短期記憶の" + action})).toHaveCount(1);
    await expect(find(".feed-scroll .ghost")).toHaveCount(0);
    await expect(find(".settings-notice")).toHaveCount(0);
    await page.getByRole("button", {name:"設定を閉じる"}).click();
    await expect(find("#cockpit-settings-dialog")).toBeHidden();
  }
  await page.reload();
  await page.waitForFunction(() => !!window.source);
  await find(".prestream-open").click();
  await find("#cockpit-settings-tab-memory").click();
  await expect(panel).toContainText("途中保存");
  await expect(panel).toContainText("2025");
  await page.evaluate(() => {
    const snapshot = window.state({status:"restored"});
    snapshot.memory.shortTerm.trigger = "final";
    window.emit("state", snapshot);
  });
  await expect(panel).toContainText("復元済み");
  await expect(panel).toContainText("最終保存");
  await page.evaluate(() => {
    const snapshot = window.state();
    snapshot.role.id = "other";
    window.emit("state", snapshot);
  });
  await expect(reset).toBeDisabled();
  await update({});
  await reset.click();
  await expect(confirm).toBeVisible();
  await reset.click();
  await expect(confirm).toHaveCount(0);
  await reset.click();
  await update({roleId:"other"});
  await expect(confirm).toHaveCount(0);
  await reset.click();
  for (const phase of ["opening","open","closing"]) {
    await update({roleId:"other",phase});
    await expect(confirm).toHaveCount(0);
    await expect(reset).toBeDisabled();
  }
  assert.deepEqual(await page.evaluate(() => window.requests), []);
  await update({});
  await expect(reset).toBeEnabled();
  await reset.scrollIntoViewIfNeeded();
  const before = await bounds();
  for (const letter of ["m", "w"]) {
    const roleId = letter.repeat(32);
    await update({roleId,long:true});
    const target = find(".reset-target strong");
    await expect(target).toHaveText(roleId);
    assert.deepEqual(await bounds(), before);
    await reset.click();
    await expect(confirm).toBeVisible();
    assert.deepEqual(await bounds(), before);
    assert.ok(await target.evaluate(el => {
      const box = el.parentElement.getBoundingClientRect();
      return Array.from(el.getClientRects()).every(r => r.left >= box.left && r.right <= box.right && r.bottom <= box.bottom);
    }));
    await reset.click();
  }
  await update({long:true,status:"failed"});
  await expect(panel).toContainText("最終保存に失敗");
  await page.evaluate(() => {
    for (const [kind,phase] of [["restored","restore"],["saved","checkpoint"],["saved","final"],["failed","final"]]) {
      window.emit("diagnostic", {type:"shortTermMemory", kind, phase, message:"PRIVATE"});
    }
  });
  await expect(find(".settings-notice")).toContainText("短期記憶の最終保存に失敗");
  assert.deepEqual(await bounds(), before);
  assert.equal(await panel.evaluate(el => el.scrollWidth > el.clientWidth), false);
  await page.screenshot({path:fileURLToPath(new URL(width+"-failure.png", output))});
  await reset.click();
  await confirm.click();
  await expect(find(".settings-notice")).toContainText("短期記憶のリセットに失敗");
  assert.deepEqual(await bounds(), before);
  await reset.click();
  await confirm.click();
  await expect(reset).toBeDisabled();
  await expect(panel).toContainText("未保存");
  assert.deepEqual(await page.evaluate(() => window.requests), Array(2).fill(["POST",{roleId:"trial",confirmed:true}]));
  await find("#cockpit-settings-tab-log").click();
  const log = find(".feed-scroll");
  for (const action of ["復元","途中保存","最終保存","リセット"]) await expect(log).toContainText("短期記憶: " + action);
  await expect(log.locator(".feed-failure")).toHaveCount(2);
  for (const [phase, action] of [["restore","復元"],["checkpoint","途中保存"]]) {
    await page.evaluate(phase => window.emit("diagnostic", {type:"shortTermMemory", kind:"failed", phase}), phase);
    await expect(find(".settings-notice")).toContainText("短期記憶の" + action + "に失敗");
  }
  await expect(log.locator(".feed-failure")).toHaveCount(4);
  await expect(log).not.toContainText("PRIVATE");
  assert.deepEqual(errors, []);
  await page.close();
}

const browser = await chromium.launch({args:["--log-file="+fileURLToPath(new URL("chromium.log", output))]});
try {
  await verify(browser, 1280, 800);
  await verify(browser, 760, 640);
  await verify(browser, 721, 800);
  await verify(browser, 360, 640);
  await verify(browser, 320, 480);
} finally {
  await browser.close();
}
