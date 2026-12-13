// Run explicitly with Node and the editor workspace's Playwright Chromium.
// Every URL is intercepted. No server, profile or live settings are used.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = new URL("../../../../../", import.meta.url);
const { chromium, expect } = createRequire(new URL("apps/editor/package.json", root))("@playwright/test");
const output = new URL("tmp/cockpit-settings-wave-2c/", root);
await mkdir(output, { recursive: true });
const fixture = `<!doctype html><html lang="ja"><meta charset="utf-8"><div id="root"></div><script type="module">
import { h, render, useState } from "./vendor/htm.preact.standalone.mjs";
import { DiscordPanel } from "./ui/discord-panel.mjs";
import { CockpitSettingsModal } from "./ui/settings-drawer.mjs";
import { injectStyles } from "./ui/styles.mjs";
import { SettingsNotifications, createSettingsNotifications } from "./ui/settings/notifications.mjs";
injectStyles(document);
const notifications = createSettingsNotifications();
window.clearToast = () => notifications.dismiss();
window.log = () => notifications.getSnapshot().records;
window.posts = [];
window.calls = [];
window.hold = "";
window.fail = "";
const long = "同じ名前の候補".repeat(30) + "a".repeat(100);
const windows = ["アークナイツ", long + "甲", long + "乙"].map(title => ({ title, processName: "Arknights" }));
let prep = { guildId: "g", channelId: "c", sttEngine: "whisper" };
const settings = {
  visionTarget: windows[0], visionHistory: { frameCount: 4, intervalMs: 2000 },
  channel: { configured: true, url: "ws://127.0.0.1:17310/channel?token=••••" },
  stream: { phase: "closed" }, chat: { source: "https://youtube.com/live/example", enteredThisBoot: false },
  streamPrep: { directAudio: { stream: false, discord: true }, windowAudio: { stream: false, discord: false }, ocrEnabled: false },
  directAudioSupported: true
};
const fetchImpl = async (path, init) => {
  const body = JSON.parse(init?.body || "{}");
  if (init?.method === "POST") posts.push({ path, body });
  calls.push(path);
  if (window.hold === path) await new Promise(resolve => { window.release = resolve; });
  if (fail === path) return Response.json({ error: "secret-123" }, { status: 409 });
  switch (path) {
    case "/api/vision-target": return Response.json({ visionTarget: body });
    case "/api/audio-device": return Response.json({ audioDevice: body });
    case "/api/windows": return Response.json({ windows });
    case "/api/devices": case "/api/audio-devices": return Response.json({ devices: [{ name: long + "A" }, { name: long + "B" }] });
    case "/api/vision-history": return Response.json({ visionHistory: body });
    case "/api/discord/catalog": return Response.json({ guilds: [
      { id: "g", name: "Church in the Forest", channels: [{ id: "c", name: "一般" }] },
      { id: "h", name: long + "乙", channels: [{ id: "d", name: long + "丙" }] }] });
    case "/api/discord/vision-target": return Response.json({ visionTarget: init ? body : windows[0] });
    case "/api/discord/prep":
      if ("guildId" in body) prep.channelId = null;
      prep = { ...prep, ...body };
      return Response.json({ prep });
    default: return Response.json({});
  }
};
function Harness() {
  const [state, change] = useState(settings);
  window.update = patch => change(old => ({ ...old, ...patch }));
  const saveStreamPrep = async request => {
    const res = await request();
    if (!res.ok) throw res;
  };
  return h(CockpitSettingsModal, { open: true, settings: state, notifications, fetchImpl, saveStreamPrep,
    discordAvailable: true, chatDisplay: state.chatDisplay, applySnapshot: window.update });
}
render(h(Harness), document.querySelector("#root"));
window.showPanel = () => render(h(DiscordPanel, {
  stream: { phase: "open", experience: "discord", connection: "joined" },
  visionHistory: settings.visionHistory, fetchImpl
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
  const tab = name => find("#cockpit-settings-tab-" + name).click();
  const bounds = () => find("[role=dialog], .cockpit-settings-head, [role=tab]").evaluateAll(nodes =>
    nodes.map(node => node.getBoundingClientRect().toJSON()));
  const stable = async () => {
    assert.deepEqual(await bounds(), initial);
    assert.deepEqual(await find("html, [role=dialog], [role=tabpanel]:visible").evaluateAll(nodes =>
      nodes.filter(node => node.scrollWidth > node.clientWidth).map(node => node.id || node.tagName)), []);
  };
  await expect(find("#vision-target-select")).toHaveValue("アークナイツ");
  const initial = await bounds();
  await stable();
  await shot("stream");
  async function holdRequest(path, button) {
    const before = await page.evaluate(path => {
      window.release = null;
      window.hold = path;
      return calls.filter(p => p === path).length;
    }, path);
    await button.focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => !!window.release);
    await page.waitForTimeout(90);
    await page.keyboard.press("Enter");
    await expect(button).toBeFocused();
    assert.equal(await page.evaluate(path => calls.filter(p => p === path).length, path), before + 1);
  }
  async function releaseRequest() {
    await page.evaluate(() => { window.hold = ""; window.release(); });
  }
  const failure = async (path, operation, selector, moveTo) => {
    await page.evaluate(path => window.fail = path, path);
    const button = find(selector);
    await button.scrollIntoViewIfNeeded();
    const before = await button.boundingBox();
    const count = await page.evaluate(() => log().length);
    const isButton = await button.evaluate(node => node.tagName === "BUTTON");
    if (isButton) {
      await holdRequest(path, button);
      if (moveTo) await find(moveTo).focus();
      await releaseRequest();
    } else {
      await button.click();
    }
    await expect.poll(() => page.evaluate(() => log().length)).toBe(count + 1);
    const record = await page.evaluate(() => log().at(-1));
    assert.equal(record.operation, operation);
    assert.match(record.cause, /409/);
    assert.doesNotMatch(JSON.stringify(record), /secret-123/);
    if (isButton) await expect(moveTo ? find(moveTo) : button).toBeFocused();
    if (!moveTo) assert.deepEqual(await button.boundingBox(), before);
    await stable();
    await page.evaluate(() => window.fail = "");
  };
  async function checkReselection(path, selector, button, first, next, result) {
    const select = find(selector);
    await select.selectOption({ index: first });
    await holdRequest(path, find(button));
    await select.selectOption({ index: next });
    await releaseRequest();
    await expect(find(button)).toHaveAttribute("aria-disabled", "false");
    await expect(select).toHaveValue(result);
  }
  const win = find("#vision-target-select");
  await win.selectOption({ index: 2 });
  assert.equal(await page.evaluate(() => posts.length), 0);
  await page.evaluate(() => update({ visionTarget: { title: "X".repeat(300) } }));
  await expect(win).toHaveValue(/乙$/);
  await stable();
  await shot("stream-long");
  await failure("/api/vision-target", "visionTarget", ".btn-vision-target-set");
  await expect(win).toHaveValue(/乙$/);
  await checkReselection("/api/vision-target", "#vision-target-select", ".btn-vision-target-set", 1, 2, /乙$/);
  await failure("/api/windows", "windows", ".btn-vision-refresh");
  const chat = find("#chat-source");
  await chat.fill("https://youtube.com/" + "X".repeat(400));
  await failure("/api/chat/connect", "chatConnect", ".btn-chat-connect");
  await expect(chat).toHaveValue(/X{400}$/);
  await expect(find(".btn-chat-connect")).toBeFocused();
  await shot("stream-failure");
  await page.evaluate(() => update({ chatDisplay: "live" }));
  await failure("/api/chat/disconnect", "chatDisconnect", ".btn-chat-disconnect");
  const channel = find("#channel-url");
  await channel.fill("ws://127.0.0.1/channel?token=secret-123");
  await failure("/api/channel", "channel", ".btn-channel-set");
  await expect(channel).toHaveValue(/secret-123$/);
  await find(".btn-channel-set").click();
  await expect(channel).toHaveValue("");
  const count = find("#stream-frame-count");
  await count.fill("7");
  await expect(find("#cockpit-settings-panel-prepare button[type=submit]")).toBeDisabled();
  await count.fill("5");
  await failure("/api/vision-history", "visionHistory", "#cockpit-settings-panel-prepare button[type=submit]");
  await expect(count).toHaveValue("5");
  await find("#cockpit-settings-panel-prepare button[type=submit]").click();
  assert.deepEqual(await page.evaluate(() => posts.at(-1).body), { frameCount: 5, intervalMs: 2000 });
  await failure("/api/stream/ocr-enabled", "screenOcr", "#stream-ocr-enabled");
  await failure("/api/window-audio", "windowAudio", "#stream-window-audio-enabled");
  await failure("/api/direct-audio", "directAudio", "#stream-direct-audio-enabled");
  await expect(find("#stream-direct-audio-enabled")).not.toBeChecked();
  await failure("/api/stream/start", "streamStart", ".btn-start");
  assert.match(await page.evaluate(() => posts.at(-1).body.device), /A$/);
  await find(".prepare-more summary").click();
  await stable();
  await shot("details");
  await failure("/api/audio-devices", "audioDevice", ".btn-audio-refresh");
  await failure("/api/audio-device", "audioDevice", ".btn-audio-device-set");
  await checkReselection("/api/audio-device", "#audio-device-select", ".btn-audio-device-set", 1, 0, /A$/);
  await tab("discord");
  await find(".btn-discord-catalog").click();
  await expect(find("#discord-guild-select option")).toHaveCount(3);
  await page.evaluate(() => { clearToast(); });
  await stable();
  await shot("discord");
  await find("#discord-guild-select").selectOption("h");
  await expect(find("#discord-channel-select")).toHaveValue("");
  await find("#discord-channel-select").selectOption("d");
  await expect(find("#discord-channel-select")).toHaveValue("d");
  await find("#discord-vision-select").selectOption({ index: 3 });
  await expect.poll(() => page.evaluate(() => posts.at(-1).body.title)).toMatch(/乙$/);
  await stable();
  await shot("discord-long");
  await failure("/api/discord/catalog", "discordCatalog", ".btn-discord-catalog");
  await failure("/api/stream/start", "discordJoin", ".btn-discord-join");
  assert.deepEqual(await page.evaluate(() => posts.at(-1).body), { experience: "discord" });
  await shot("discord-failure");
  await failure("/api/stream/start", "discordJoin", ".btn-discord-join", "#discord-guild-select");
  await page.evaluate(() => update({ stream: { phase: "open", experience: "discord" }, channel: { body: false }, directAudioSupported: false }));
  await expect(find("#discord-guild-select")).toBeDisabled();
  await expect(find(".btn-discord-join")).toHaveCount(0);
  await tab("prepare");
  await expect(find("#device-select")).toBeDisabled();
  await expect(find("#channel-url, .btn-chat-connect")).toHaveCount(0);
  await expect(find("#vision-target-select")).toBeEnabled();
  await stable();
  // The live sidebar has no settings notification provider.
  await page.evaluate(() => { window.fail = "/api/vision-history"; window.showPanel(); });
  const sidebar = find(".discord-panel .vision-history-settings");
  const panelCount = sidebar.locator("#discord-panel-frame-count");
  await panelCount.fill("6");
  await sidebar.locator("button").click();
  await expect(sidebar.getByRole("status")).toContainText("未保存（画面履歴を保存できませんでした）");
  await expect(panelCount).toHaveValue("6");
  await page.evaluate(() => window.fail = "");
  await sidebar.locator("button").click();
  await expect(sidebar.getByRole("status")).toHaveText("保存済み");
  await expect(panelCount).toHaveValue("6");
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
