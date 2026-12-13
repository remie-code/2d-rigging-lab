// Run explicitly with Node and the editor workspace's Playwright Chromium.
// Every URL is intercepted. No server, profile or live settings are used.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = new URL("../../../../../", import.meta.url);
const { chromium, expect } = createRequire(new URL("apps/editor/package.json", root))("@playwright/test");
const output = new URL("tmp/cockpit-settings-wave-2d/", root);
await mkdir(output, { recursive: true });
const fixture = `<!doctype html><html lang="ja"><meta charset="utf-8"><div id="root"></div><script type="module">
import { h, render, useState } from "./vendor/htm.preact.standalone.mjs";
import { CockpitSettingsModal } from "./ui/settings-drawer.mjs";
import { injectStyles } from "./ui/styles.mjs";
import { SettingsNotifications, createSettingsNotifications } from "./ui/settings/notifications.mjs";
injectStyles(document);
const notifications = createSettingsNotifications();
const role = { id: "mio", displayName: "ミオ", roles: [{id:"mio", displayName:"ミオ"}, {id:"ai", displayName:"アイ"}],
  brain: "codex", voice: {engine:"elevenlabs", elevenLabsVoiceId:"test", aivisSpeaker:42}, speakStartMode:"classic" };
window.calls = [];
window.records = () => notifications.getSnapshot().records;
function Harness() {
  const [settings, update] = useState({role, codexFast:{enabled:true}, compaction:{thresholdTokens:200000}});
  window.patch = fields => update({...settings,...fields});
  const fetchImpl = async (path, init) => {
    if (path.startsWith("/api/conversation-instructions/") && (!init?.method || init.method === "GET")) {
      return Response.json({ok:true,roleId:settings.role.id,instruction:"説明".repeat(300),isOverride:true,revision:1,
        soulSkills:[{name:"screen",path:"skills/screen",body:"x".repeat(800)}]});
    }
    if (!["POST","PUT","DELETE"].includes(init?.method)) return Response.json({});
    const body = init.body ? JSON.parse(init.body) : {};
    window.calls.push({path,body});
    if (window.fail) await new Promise(resolve => setTimeout(resolve, 150));
    if (window.fail) return Response.json({error:"secret"}, {status:409});
    if (path === "/api/role/edit") return Response.json({...settings, role:{...role,...body,displayName:body.name.display}});
    if (path === "/api/role/new") return Response.json({...settings, role:{...role,id:body.id,displayName:body.name,roles:[...role.roles,{id:body.id,displayName:body.name}]}});
    return Response.json(settings);
  };
  return h(CockpitSettingsModal, {open:true,settings,fetchImpl,notifications,speakStartFixed:true,applySnapshot:update});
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
  const click = selector => find(selector).click();
  async function delayedFailure(selector, operation, move = false) {
    const before = await page.evaluate(() => [window.calls.length, window.records().length]);
    await find(selector).focus();
    await find(selector).evaluate(button => {
      button.click();
      button.click(); // Same task, before Preact renders the busy state.
    });
    await expect(find(selector)).toHaveAttribute("aria-disabled", "true");
    await page.keyboard.press("Enter");
    const target = move ? ".cockpit-settings-close" : selector;
    if (move) await find(target).focus();
    await expect.poll(() => page.evaluate(() => window.records().length)).toBe(before[1] + 1);
    await expect(find(selector)).toBeEnabled();
    await expect(find(target)).toBeFocused();
    assert.deepEqual(await page.evaluate(() => [window.calls.length, window.records().at(-1)?.operation]),
      [before[0] + 1, operation]);
  }
  await click("#cockpit-settings-tab-role");
  const stable = async () => assert.deepEqual(await find("html, [role=dialog], [role=tabpanel]:visible").evaluateAll(nodes =>
    nodes.filter(node => node.scrollWidth > node.clientWidth).map(node => node.id || node.tagName)), []);
  await expect(find("#role-display")).toHaveValue("ミオ");
  await stable();
  await shot("role");
  await click(".role-codex summary");
  await stable();
  await shot("codex");
  await expect(find(".role-voices .speak-start-select")).toBeDisabled();
  await find("#role-elevenlabs-voice").fill("sample");
  await find("#role-voice-engine-select").selectOption("aivis");
  await expect(find("#role-elevenlabs-voice")).toHaveCount(0);
  await expect(find("#role-aivis-speaker")).toHaveValue("42");
  await find("#role-display").fill("変更");
  await page.evaluate(() => { window.fail = true; });
  for (const move of [false, true]) {
    await delayedFailure(".btn-role-save", "roleEdit", move);
    await delayedFailure(".btn-role-set", "roleSelect", move);
  }
  for (const [selector, operation] of [
    [".codex-fast-toggle","codexFast"], [".btn-compact-threshold-set","compactThreshold"]
  ]) {
    await click(selector);
    await expect.poll(() => page.evaluate(() => window.records().at(-1)?.operation)).toBe(operation);
  }
  await expect(find("#role-display")).toHaveValue("変更");
  await expect(find(".codex-fast-toggle")).toBeChecked();
  assert.equal(await page.evaluate(() => window.records().length), 6);
  await shot("failure");
  await page.evaluate(() => { window.fail = false; });
  await click(".btn-role-save");
  await expect(find("#cockpit-settings-panel-role h3").filter({hasText:"変更の設定"})).toBeVisible();
  const saved = await page.evaluate(() => window.calls.at(-1).body);
  assert.deepEqual(saved.voice,{engine:"aivis",aivisSpeaker:42,elevenLabsVoiceId:"sample"});
  assert.equal(saved.speakStartMode,"classic");
  await click(".conversation-instruction-open");
  await expect(find("#conversation-instruction-body")).toHaveValue(/説明/);
  await click(".conversation-instruction-soul-skills summary");
  await stable();
  await shot("instructions");
  await find("#conversation-instruction-body").fill("編集");
  await page.evaluate(() => { window.fail = true; });
  for (const move of [false, true]) {
    await delayedFailure(".conversation-instruction-save", "instructionSave", move);
    await delayedFailure(".conversation-instruction-reset", "instructionReset", move);
  }
  await expect(find("#conversation-instruction-body")).toHaveValue("編集");
  await page.evaluate(() => { window.fail = false; });
  await click(".conversation-instruction-back");
  await click(".cockpit-settings-dirty-warning button:last-child");
  await expect(find("#conversation-instruction-body")).toHaveValue("編集");
  await click(".conversation-instruction-back");
  await click(".cockpit-settings-dirty-warning button:first-of-type");
  await click(".role-create-open");
  await expect(find("#new-role-id")).toBeFocused();
  await find("#new-role-id").fill("mio");
  await click(".btn-role-new");
  await expect(find(".role-validation")).not.toBeEmpty();
  await find("#new-role-id").fill("new");
  await find("#new-role-name").fill("新規");
  await page.evaluate(() => { window.fail = true; });
  await delayedFailure(".btn-role-new", "roleCreate", true);
  await delayedFailure(".btn-role-new", "roleCreate");
  await expect(find("#new-role-name")).toHaveValue("新規");
  await stable();
  await shot("create");
  await page.evaluate(() => { window.fail = false; });
  await click(".btn-role-new");
  await expect(find("#role-select")).toHaveValue("new");
  await page.evaluate(() => window.patch({stream:{phase:"open"}, role:{id:"new",displayName:"長い名前".repeat(40),roles:[{id:"new",displayName:"x".repeat(230)}]}}));
  for (const selector of ["#role-select",".btn-role-set",".role-create-open","#role-display",".btn-role-save"]) await expect(find(selector)).toBeDisabled();
  await stable();
  await shot("long");
  await click(".conversation-instruction-open");
  await expect(find("#conversation-instruction-body")).toBeDisabled();
  await stable();
  await shot("personality");
  await click(".conversation-instruction-back");
  await expect(find(".conversation-instruction-open")).toBeFocused();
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
