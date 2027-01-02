// Run explicitly with Node. Only intercepted files, fake HTTP replies and a
// local EventTarget are used. No running cockpit, profile or real venue.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = new URL("../../../../../", import.meta.url);
const { chromium, expect } = createRequire(new URL("apps/editor/package.json", root))("@playwright/test");
const output = fileURLToPath(new URL("tmp/cockpit-long-term-intuition/", root));
await mkdir(output, { recursive: true });
process.chdir(output);
const log = join(output, "chromium.log");
const browser = await chromium.launch({ args: ["--disable-gpu", "--log-file=" + log], env: { ...process.env, CHROME_LOG_FILE: log } });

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
    longTermIntuition: { stream: { enabled: true, threshold: 0.7 }, discord: { enabled: true, threshold: 0.7 } },
    longTermIntuitionRevision: 1,
    longTermIntuitionStatus: {
      stream: { state: "stopped", reason: "venue-closed" }, discord: { state: "stopped", reason: "venue-closed" },
      [venue]: { state: "preparing" }
    },
    transcripts: [{ speaker: "you", text: "あの攻撃さ", appendedAtMs: Date.now() }]
  };
  const page = await browser.newPage({ viewport: { width, height }, serviceWorkers: "block" });
  const errors = [], posts = [];
  let failure = false, hold = null;
  page.setDefaultTimeout(5000);
  page.on("pageerror", e => { errors.push(e.message); console.error(e); });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { async writeText(text) { window.copied = text; } }
    });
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
      if (path === "/api/long-term-intuition" && request.method() === "POST") {
        const body = request.postDataJSON();
        posts.push(body);
        if (failure) return route.fulfill({ status: 500, json: { error: "PRIVATE" + long } });
        const { venue: target, ...patch } = body;
        Object.assign(state.longTermIntuition[target], patch);
        state.longTermIntuitionStatus[target] = state.longTermIntuition[target].enabled
          ? { state: "preparing" } : { state: "stopped", reason: "disabled" };
        const json = structuredClone({
          longTermIntuition: state.longTermIntuition, longTermIntuitionRevision: ++state.longTermIntuitionRevision,
          longTermIntuitionStatus: state.longTermIntuitionStatus
        });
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
  const toggle = name => find("#" + name + "-long-term-intuition-enabled");
  const threshold = name => find("#" + name + "-long-term-intuition-threshold");
  const update = async status => {
    state.longTermIntuitionStatus[venue] = status;
    state.longTermIntuitionRevision++;
    await send("state", state);
  };
  const shot = suffix => page.screenshot({ path: join(output, venue + "-" + width + "-" + suffix + ".png") });
  const bounds = () => find("[role=dialog], .cockpit-settings-head, [role=tab]").evaluateAll(nodes =>
    nodes.map(node => node.getBoundingClientRect().toJSON()));
  await page.goto("http://cockpit.invalid/");
  const conversation = find(".convo-list");
  await expect(conversation).toContainText("あの攻撃さ");
  await find("#cockpit-settings-trigger").click();
  if (discord) await tab("discord");
  await find(discord ? ".discord-more > summary" : ".prepare-more > summary").click();
  const current = toggle(venue);
  const field = threshold(venue);
  const status = find("#" + venue + "-long-term-intuition-status");
  const save = find(".intuition-threshold:visible button");
  await expect(current).toBeChecked();
  await expect(current).toHaveAccessibleName("長期的直観");
  await expect(current).toHaveAccessibleDescription(/記憶が使えるときは OFF でも本人から検索/);
  await expect(status).toHaveText("準備中");
  await expect(field).toHaveAccessibleDescription(/低いほど敏感/);
  await expect(field).toHaveValue("0.70");
  await page.evaluate(() => document.fonts.ready);
  await field.scrollIntoViewIfNeeded();
  const initial = await bounds();
  const stable = async () => {
    assert.deepEqual(await bounds(), initial);
    assert.deepEqual(await find("[role=dialog], [role=tabpanel]:visible, .feed-scroll:visible").evaluateAll(nodes =>
      nodes.filter(n => n.scrollWidth > n.clientWidth).map(n => n.id || n.className)), []);
    await expect(find("[role=dialog]")).not.toContainText("PRIVATE");
  };
  if (discord) {
    state.stream.connection = "disconnected";
    await update({ state: "stopped", reason: "venue-closed" });
    await expect(status).toContainText("VC 未接続");
    await stable();
    await shot("disconnected");
    state.stream.connection = "joined";
  }
  await update({ state: "ready", device: "cuda" });
  await expect(status).toHaveText("稼働中（GPU）");
  await stable();
  await shot("ready");
  await current.click();
  await expect(current).not.toBeChecked();
  await expect(status).toContainText("停止");
  failure = true;
  await current.press("Space");
  await expect(find(".settings-notice")).toContainText("長期的直観の保存");
  await expect(current).not.toBeChecked();
  await stable();
  failure = false;
  await current.click();
  await expect(current).toBeChecked();
  for (const value of ["-0.01", "1.01", ""]) {
    await field.fill(value);
    await expect(save).toBeDisabled();
    await expect(field).toHaveAttribute("aria-invalid", "true");
  }
  for (const value of ["0", "1", "0.925"]) {
    await field.fill(value);
    await expect(save).toBeEnabled();
  }
  await update({ state: "degraded", device: "cpu", reason: "gpu-unavailable" });
  await expect(status).toContainText("CPU 代替");
  await expect(field).toHaveValue("0.925");
  await stable();
  await shot("editing");
  failure = true;
  await save.click();
  await expect(save).toBeEnabled();
  await expect(field).toHaveValue("0.925");
  await expect(find(".intuition-threshold:visible")).toContainText("未保存");
  failure = false;
  hold = Promise.withResolvers();
  await field.press("Enter");
  await expect(field).toBeDisabled();
  await expect.poll(() => posts.length).toBe(5);
  await update({ state: "failed", reason: "worker-unavailable", message: "PRIVATE" + long });
  await expect(status).toContainText("故障");
  hold.resolve();
  hold = null;
  await expect(field).toBeEnabled();
  await expect(status).toContainText("故障");
  await expect(field).toHaveValue("0.925");
  await expect(find(".intuition-threshold:visible")).toContainText("保存済み");
  await stable();
  await shot("failure");
  assert.deepEqual(posts, [
    { venue, enabled: false }, { venue, enabled: true }, { venue, enabled: true },
    { venue, threshold: 0.925 }, { venue, threshold: 0.925 }
  ]);
  const other = discord ? "stream" : "discord";
  await tab(discord ? "prepare" : "discord");
  await expect(toggle(other)).toBeChecked();
  await expect(threshold(other)).toHaveValue("0.70");
  await expect(find("#stream-ocr-enabled")).not.toBeChecked();
  await expect(find("#stream-direct-audio-enabled")).toBeChecked();
  await expect(find("#" + venue + "-visual-intuition-enabled")).toBeChecked();
  await stable();
  await tab("log");
  const feed = find(".feed-scroll");
  await send("transcript", { speaker: "game", text: long });
  await expect(conversation).toContainText(long);
  const before = await conversation.innerText();
  for (const event of [
    { kind: "worker", state: "failed", reason: "worker-unavailable" },
    { kind: "candidate", seq: 5, rank: 1, similarity: 0.54, score: 0.7 },
    { kind: "skipped", seq: 5, reason: "below-threshold", score: 0.7, threshold: 0.925 },
    { kind: "occurred", seq: 6, occurrenceId: 7, score: 0.95, threshold: 0.925 },
    { kind: "received", occurrenceId: 7, mode: "merged" },
    { kind: "recall", requestId: 3, phase: "started" },
    { kind: "speech", occurrenceId: 7, phase: "silent" },
    { kind: "recall", requestId: 3, phase: "received" },
    { kind: "speech", requestId: 3, phase: "spoken" }
  ]) await send("longTermIntuition", {
    venue, generation: 1, atMs: Date.now(), excerpt: "PRIVATE" + long, message: "PRIVATE", ...event
  });
  for (const text of ["候補 #1", "発生なし（閾値未満）", "直観が発生", "本人が一節を受領", "検索開始",
    "本人が検索結果を受領", "発声なし", "発声あり"]) await expect(feed).toContainText(text);
  assert.equal(await conversation.innerText(), before);
  await stable();
  await shot("log");
  await find(".feed-tools [aria-pressed]").click();
  await expect(feed).toContainText("長期的直観の保存");
  await expect(feed).not.toContainText("発声なし");
  await feed.getByRole("button", { name: /照合処理.*故障/ }).click();
  await expect(find(".feed-detail")).toContainText("照合処理に接続できません");
  await find(".feed-detail button").click();
  const copied = await page.evaluate(() => window.copied);
  assert.match(copied, /照合処理に接続できません/);
  assert.doesNotMatch(copied, /PRIVATE/);
  await stable();
  await shot("detail");
  assert.deepEqual(errors, []);
  await page.close();
  console.log(venue, width, height, "passed");
}

try {
  for (const venue of ["stream", "discord"]) {
    for (const [width, height] of [[1280, 800], [360, 640], [320, 480]]) await verify(venue, width, height);
  }
} finally {
  await browser.close();
}
