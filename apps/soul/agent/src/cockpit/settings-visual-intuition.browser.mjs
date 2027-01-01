// Run explicitly with Node. Only intercepted files, fake HTTP replies and a
// local EventTarget are used. No running cockpit, profile or real venue.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = new URL("../../../../../", import.meta.url);
const { chromium, expect } = createRequire(new URL("apps/editor/package.json", root))("@playwright/test");
const output = fileURLToPath(new URL("tmp/cockpit-visual-intuition/", root));
await mkdir(output, { recursive: true });
process.chdir(output);
const log = join(output, "chromium.log");
const browser = await chromium.launch({ args: ["--log-file=" + log], env: { ...process.env, CHROME_LOG_FILE: log } });

async function verify(venue, width, height) {
  const discord = venue === "discord";
  const long = "長い窓の名前".repeat(50) + "X".repeat(240);
  const state = {
    role: { id: "test", displayName: "検証", body: true }, brain: { brain: "codex" },
    ears: "listening", stream: { phase: "open", experience: venue, ...(discord && { connection: "joined" }) },
    discord: { available: true }, selfFire: { enabled: false }, bargeIn: { enabled: false },
    streamPrep: { ocrEnabled: false, directAudio: { stream: true, discord: false }, windowAudio: { stream: false, discord: false } },
    directAudioSupported: true, visionTarget: { title: long }, visionHistory: { frameCount: 4, intervalMs: 500 },
    visualIntuition: { stream: true, discord: true }, visualIntuitionRevision: 1,
    screenGaze: { stream: true, discord: true }, screenGazeRevision: 1,
    transcripts: [{ speaker: "you", text: "あの攻撃さ", appendedAtMs: Date.now() }]
  };
  const page = await browser.newPage({ viewport: { width, height }, serviceWorkers: "block" });
  const errors = [], posts = [], gazePosts = [];
  let failure = false, hold = null;
  page.setDefaultTimeout(5000);
  page.on("pageerror", e => { errors.push(e.message); console.error(e); });
  await page.addInitScript(() => {
    window.EventSource = class extends EventTarget {
      constructor() { super(); window.events = this; }
      close() {}
    };
  });
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (url.origin === "http://cockpit.invalid") {
      if (request.method() === "GET") {
        if (path === "/") return route.fulfill({ contentType: "text/html", body: await readFile(new URL("cockpit.html", import.meta.url)) });
        if (/^\/(ui|vendor|view-logic)\/[\w./-]+\.mjs$/.test(path)) {
          return route.fulfill({ contentType: "text/javascript", body: await readFile(new URL("." + path, import.meta.url)) });
        }
        if (path === "/api/state") return route.fulfill({ json: state });
        if (path.startsWith("/api/")) return route.fulfill({ json: {
          windows: [{ title: long }], visionTarget: state.visionTarget, devices: [], guildName: "検証用", channels: []
        } });
      }
      if (["/api/visual-intuition", "/api/screen-gaze"].includes(path) && request.method() === "POST") {
        const body = request.postDataJSON();
        const gaze = path === "/api/screen-gaze";
        (gaze ? gazePosts : posts).push(body);
        if (failure) return route.fulfill({ status: 500, json: { error: "PRIVATE" } });
        const key = gaze ? "screenGaze" : "visualIntuition";
        const revision = key + "Revision";
        state[key] = { ...state[key], [body.venue]: body.enabled };
        const json = { [key]: state[key], [revision]: ++state[revision] };
        if (hold) await hold.promise;
        return route.fulfill({ json });
      }
    }
    errors.push(url.href);
    return route.abort();
  });
  const find = selector => page.locator(selector);
  const send = (name, data) => page.evaluate(([name, payload]) =>
    window.events.dispatchEvent(new MessageEvent(name, { data: JSON.stringify(payload) })), [name, data]);
  const tab = name => find("#cockpit-settings-tab-" + name).click();
  const toggle = name => find("#" + name + "-visual-intuition-enabled");
  const gazeToggle = name => find("#" + name + "-screen-gaze-enabled");
  const shot = suffix => page.screenshot({ path: join(output, venue + "-" + width + "-" + suffix + ".png") });
  const bounds = () => find("[role=dialog], .cockpit-settings-head, [role=tab]").evaluateAll(nodes =>
    nodes.map(node => node.getBoundingClientRect().toJSON()));
  await page.goto("http://cockpit.invalid/");
  const conversation = find(".convo-list");
  await expect(conversation).toContainText("あの攻撃さ");
  await find("#cockpit-settings-trigger").click();
  if (discord) await tab("discord");
  const current = toggle(venue);
  await expect(current).toBeChecked();
  await expect(current).toBeEnabled();
  await expect(current).toHaveAccessibleName("画面の直感");
  await expect(current).toHaveAccessibleDescription(/自発発話が OFF でも/);
  await page.evaluate(() => document.fonts.ready);
  await current.scrollIntoViewIfNeeded();
  const initial = await bounds();
  const position = await current.boundingBox();
  const stable = async () => {
    assert.deepEqual(await bounds(), initial);
    assert.deepEqual(await find("[role=dialog], [role=tabpanel]:visible, .feed-scroll:visible").evaluateAll(nodes =>
      nodes.filter(n => n.scrollWidth > n.clientWidth).map(n => n.id || n.className)), []);
  };
  await stable();
  await shot("enabled");
  await current.click();
  await expect(current).not.toBeChecked();
  await expect(current).toBeEnabled();
  await expect(gazeToggle(venue)).toBeChecked();
  await stable();
  assert.deepEqual(await current.boundingBox(), position);
  await expect(find("#stream-ocr-enabled")).not.toBeChecked();
  await expect(find("#stream-direct-audio-enabled")).toBeChecked();
  await tab(discord ? "prepare" : "discord");
  await expect(toggle(discord ? "stream" : "discord")).toBeChecked();
  await tab(discord ? "discord" : "prepare");
  await current.scrollIntoViewIfNeeded();
  const anchor = await current.boundingBox();
  failure = true;
  await current.press("Space");
  await expect(find(".settings-notice")).toContainText("画面の直感の保存");
  await expect(current).not.toBeChecked();
  assert.deepEqual(await current.boundingBox(), anchor);
  await stable();
  failure = false;
  hold = Promise.withResolvers();
  await current.click();
  await expect(current).toBeDisabled();
  await expect.poll(() => posts.length).toBe(3);
  state.visualIntuition = { ...state.visualIntuition, [venue]: false };
  state.visualIntuitionRevision++;
  await send("state", state);
  hold.resolve();
  hold = null;
  await expect(current).toBeEnabled();
  await expect(current).not.toBeChecked();
  await current.click();
  await expect(current).toBeChecked();
  assert.deepEqual(posts, [false, true, true, true].map(enabled => ({ venue, enabled })));
  await tab("log");
  const feed = find(".feed-scroll");
  await send("transcript", { speaker: "game", text: long });
  await expect(conversation).toContainText(long);
  const before = await conversation.innerText();
  for (const event of [
    { kind: "started" }, { kind: "ready" }, { kind: "thinking", waitMs: 0 },
    { kind: "completed", reason: "intentional-silence" }, { kind: "human-wait", waitMs: 350 },
    { kind: "joined", waitMs: 100, startTick: 102 }, { kind: "completed", fired: true, startTick: 102 },
    { kind: "failed", message: "PRIVATE", title: long, atMs: Date.now() - 2100 },
    { kind: "failed", message: "PRIVATE", title: long }
  ]) await send("visualIntuition", { venue, startTick: 43, atMs: Date.now(), ...event });
  await expect(feed).toContainText("画面の観測に失敗");
  for (const text of [discord ? "Discord" : "配信", "起点 #43", "保留", "単独で思考", "沈黙を選択", "350 ms", "合流", "起点 #102 ・ 発話"]) {
    await expect(feed).toContainText(text);
  }
  await expect(feed).not.toContainText("PRIVATE");
  assert.equal(await conversation.innerText(), before);
  await stable();
  await shot("log");
  await find(".feed-tools [aria-pressed]").click();
  await expect(feed).toContainText("直感の観測");
  await expect(feed).toContainText("画面の直感の保存");
  await expect(feed).not.toContainText("沈黙を選択");
  const outages = feed.getByRole("button", { name: /直感の観測/ });
  await expect(outages).toHaveCount(2);
  await outages.last().click();
  await expect(find(".feed-detail")).toContainText("画面の観測に失敗");
  await stable();

  // A venue can keep looking at the selected window with thinking disabled.
  const reload = async () => {
    await page.reload();
    await find("#cockpit-settings-trigger").click();
    if (discord) await tab("discord");
    await page.evaluate(() => document.fonts.ready);
  };
  state.visualIntuition[venue] = false;
  state.visualIntuitionRevision++;
  await reload();
  const gaze = gazeToggle(venue);
  await expect(current).not.toBeChecked();
  await expect(gaze).toHaveAccessibleName("画面の変化に目を向ける");
  await expect(gaze).toHaveAccessibleDescription(/「画面の直感」が OFF でも、選んだ窓を観測/);
  await expect(gaze).toBeChecked();
  await gaze.evaluate(input => input.scrollIntoView({ block: "center" }));
  const group = find("[role=tabpanel]:visible .screen-options");
  if (width >= 960) {
    assert.equal((await gaze.boundingBox()).y, (await current.boundingBox()).y);
    await expect(group.locator(".screen-options-hint")).toBeVisible();
    await expect(group.locator(".screen-options-hint")).toContainText("視線が ON なら選んだ窓を観測");
    assert.equal((await group.boundingBox()).height, (await group.locator(".drawer-row").first().boundingBox()).height);
  } else {
    await expect(group.locator(".drawer-row .drawer-hint").first()).toBeVisible();
    await expect(group.locator(".drawer-row .drawer-hint").last()).toBeVisible();
  }
  await stable();
  await shot("gaze");
  await current.focus();
  await page.keyboard.press("Tab");
  await expect(gaze).toBeFocused();
  await page.keyboard.press("Space");
  await expect(gaze).not.toBeChecked();
  await expect(gaze).toBeEnabled();
  await expect(current).not.toBeChecked();
  await tab(discord ? "prepare" : "discord");
  await expect(gazeToggle(discord ? "stream" : "discord")).toBeChecked();
  await reload();
  await expect(gaze).toBeEnabled();
  await expect(gaze).not.toBeChecked();
  await gaze.scrollIntoViewIfNeeded();
  const gazePosition = await gaze.boundingBox();
  failure = true;
  await gaze.click();
  await expect(find(".settings-notice")).toContainText("画面への視線の保存に失敗");
  await expect(find(".settings-notice")).not.toContainText("PRIVATE");
  await expect(gaze).not.toBeChecked();
  assert.deepEqual(await gaze.boundingBox(), gazePosition);
  await stable();
  await shot("gaze-failure");
  failure = false;
  hold = Promise.withResolvers();
  await gaze.click();
  await expect(gaze).toBeDisabled();
  await expect.poll(() => gazePosts.length).toBe(3);
  state.screenGaze = { ...state.screenGaze, [venue]: false };
  state.screenGazeRevision++;
  state.visualIntuition[venue] = true;
  state.visualIntuitionRevision++;
  await send("state", state);
  await expect(current).toBeChecked();
  hold.resolve();
  hold = null;
  await expect(gaze).toBeEnabled();
  await expect(gaze).not.toBeChecked();
  await find('label[for="' + venue + '-screen-gaze-enabled"]').click();
  await expect(gaze).toBeChecked();
  assert.deepEqual(gazePosts, [false, true, true, true].map(enabled => ({ venue, enabled })));
  await stable();
  assert.deepEqual(errors, []);
  await page.close();
  console.log(venue, width, height, "passed");
}

try {
  for (const venue of ["stream", "discord"]) {
    for (const [width, height] of [[1280, 800], [960, 720], [360, 640], [320, 480]]) await verify(venue, width, height);
  }
} finally {
  await browser.close();
}
