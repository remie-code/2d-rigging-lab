// Run explicitly with Node. Only intercepted files, fake HTTP replies and a
// local EventTarget are used. No running cockpit, profile or real venue.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = new URL("../../../../../", import.meta.url);
const { chromium, expect } = createRequire(new URL("apps/editor/package.json", root))("@playwright/test");
const output = fileURLToPath(new URL("tmp/cockpit-voice-intuition/", root));
await mkdir(output, { recursive: true });
process.chdir(output);
const log = join(output, "chromium.log");
const browser = await chromium.launch({ args: ["--log-file=" + log], env: { ...process.env, CHROME_LOG_FILE: log } });

async function verify(width, height) {
  const state = {
    role: { id: "test", displayName: "検証", body: true }, brain: { brain: "codex" },
    ears: "listening", stream: { phase: "open", experience: "stream" },
    discord: { available: true }, selfFire: { enabled: false }, bargeIn: { enabled: false },
    streamPrep: { ocrEnabled: false, directAudio: { stream: false, discord: false }, windowAudio: { stream: false, discord: false } },
    directAudioSupported: true, visionTarget: { title: "ゲーム" }, visionHistory: { frameCount: 4, intervalMs: 500 },
    visualIntuition: { stream: true, discord: true }, visualIntuitionRevision: 1,
    voiceIntuition: { stream: "standard", discord: "standard" }, voiceIntuitionRevision: 1,
    voiceIntuitionStatus: { state: "idle", connected: false },
    screenGaze: { stream: true, discord: true }, screenGazeRevision: 1,
    transcripts: [{ speaker: "you", text: "あの攻撃さ", appendedAtMs: Date.now() }]
  };
  const page = await browser.newPage({ viewport: { width, height }, serviceWorkers: "block" });
  const errors = [], posts = [];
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
          windows: [{ title: "ゲーム" }], visionTarget: state.visionTarget, devices: [], guildName: "検証用", channels: []
        } });
      }
      if (path === "/api/voice-intuition") {
        const body = request.postDataJSON();
        posts.push(body);
        if (failure) return route.fulfill({ status: 500, json: { error: "PRIVATE" } });
        state.voiceIntuition = { ...state.voiceIntuition, [body.venue]: body.level };
        const json = { voiceIntuition: state.voiceIntuition, voiceIntuitionRevision: ++state.voiceIntuitionRevision };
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
  const status = async value => {
    state.voiceIntuitionStatus = value;
    state.voiceIntuitionRevision++;
    await send("state", state);
  };
  const tab = name => find("#cockpit-settings-tab-" + name).click();
  const shot = suffix => page.screenshot({ path: join(output, width + "-" + suffix + ".png") });
  await page.goto("http://cockpit.invalid/");
  const conversation = find(".convo-list");
  await expect(conversation).toContainText("あの攻撃さ");
  await find("#cockpit-settings-trigger").click();
  await page.evaluate(() => document.fonts.ready);

  const level = find("#stream-voice-intuition-level");
  const panel = find("#cockpit-settings-panel-prepare");
  const row = panel.locator(".drawer-row", { has: level });
  await expect(level).toHaveAccessibleName("声の直感");
  await expect(level).toHaveAccessibleDescription("今は気づいた記録だけを取ります。");
  await expect(level).toHaveValue("standard");
  assert.deepEqual(await level.locator("option").allTextContents(), ["切", "控えめ", "標準", "敏感"]);
  assert.ok(await row.evaluate(node => node.previousElementSibling.matches(".screen-options")));
  await expect(panel.locator('label[for="stream-direct-audio-enabled"]')).toHaveText("配信者の声を直接入力");
  await expect(panel.locator("h3")).toHaveText(["今回の配信", "直感"]);
  await expect(find("#discord-voice-intuition-level")).toHaveCount(0);

  await level.evaluate(node => node.scrollIntoView({ block: "center" }));
  // 選択欄、説明の行、次の項目。説明が替わっても動かない。
  const position = () => find("#stream-voice-intuition-level, .voice-level-hint, #stream-long-term-intuition-enabled")
    .evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
  const initial = await position();
  const stable = async () => {
    assert.deepEqual(await position(), initial);
    await noOverflow();
  };
  const noOverflow = async () => assert.deepEqual(
    await find("html, [role=dialog], [role=tabpanel]:visible, .feed-scroll:visible").evaluateAll(nodes =>
      nodes.filter(n => n.scrollWidth > n.clientWidth).map(n => n.id || n.className || n.tagName)), []);
  assert.ok(initial[0].width < 130, "選択欄は言葉の長さに合わせる");
  await stable();
  await shot("recording-only");

  // マウスを使わず選び、保存後もそのまま次を選べる。
  await panel.locator("#stream-screen-gaze-enabled").focus();
  await page.keyboard.press("Tab");
  await expect(level).toBeFocused();
  for (const [key, value] of [["ArrowDown", "high"], ["ArrowUp", "standard"], ["ArrowUp", "low"], ["ArrowUp", "off"]]) {
    await page.keyboard.press("Space");
    await page.keyboard.press(key);
    if (value === "low") await shot("picker");
    await page.keyboard.press("Enter");
    await expect(level).toHaveValue(value);
    await expect(level).toBeEnabled();
    await expect(level).toBeFocused();
    await expect(level).toHaveAccessibleDescription(value === "off"
      ? "いつもと違う声に気づくと、続きを聞いてから考えます。" : "今は気づいた記録だけを取ります。");
    await stable();
  }
  assert.deepEqual(posts.splice(0), ["high", "standard", "low", "off"].map(level => ({ venue: "stream", level })));
  await page.keyboard.press("Tab");
  await expect(find(".prep-material > summary")).toBeFocused();

  failure = true;
  await level.selectOption("high");
  await expect(find(".settings-notice")).toContainText("声の直感の保存に失敗");
  await expect(find(".settings-notice")).not.toContainText("PRIVATE");
  await expect(level).toHaveValue("off");
  await stable();
  await shot("failure");
  failure = false;

  // 保存の応答より新しい変更が先に届いた場合は、新しいほうを残す。
  hold = Promise.withResolvers();
  await level.selectOption("high");
  await expect(level).toBeDisabled();
  await expect(level).toHaveValue("off");
  await expect.poll(() => posts.length).toBe(2);
  state.voiceIntuition = { ...state.voiceIntuition, stream: "low" };
  state.voiceIntuitionRevision++;
  await send("state", state);
  hold.resolve();
  hold = null;
  await expect(level).toBeEnabled();
  await expect(level).toHaveValue("low");

  await status({ state: "learning", connected: true });
  await expect(level).toHaveAccessibleDescription("いつもと違う声に気づくと、続きを聞いてから考えます。 いつもの声を覚えています");
  await noOverflow();
  // 添え書きが増えても、選択欄と次の項目は動かない。
  const learning = await position();
  assert.deepEqual([learning[0], learning[2]], [initial[0], initial[2]]);
  await shot("learning");
  await status({ state: "learning", connected: false });
  await expect(level).toHaveAccessibleDescription("今は気づいた記録だけを取ります。 いつもの声を覚えています");
  await noOverflow();
  await shot("recording-only-learning");
  await level.selectOption("off");
  await expect(level).toHaveAccessibleDescription("いつもと違う声に気づくと、続きを聞いてから考えます。");
  await expect(row).not.toContainText("いつもの声を覚えています");
  await level.selectOption("standard");
  await status({ state: "ready", connected: true });
  await expect(level).toHaveAccessibleDescription("いつもと違う声に気づくと、続きを聞いてから考えます。");
  await noOverflow();
  await shot("ready");

  await page.reload();
  await find("#cockpit-settings-trigger").click();
  await expect(level).toHaveValue("standard");
  await tab("discord");
  await expect(find("#cockpit-settings-panel-discord")).not.toContainText("声の直感");

  await tab("log");
  const feed = find(".feed-scroll");
  const before = await conversation.innerText();
  for (const event of [
    { kind: "marked", strength: 2.3 }, { kind: "words", outcome: "heard", text: "PRIVATE" }, { kind: "ready" },
    { kind: "thinking" }, { kind: "completed", fired: false, reason: "intentional-silence" },
    { kind: "marked", strength: 1.9 }, { kind: "words", outcome: "discarded" }, { kind: "dropped" },
    { kind: "joined" }, { kind: "completed", fired: true }, { kind: "expired" },
    { kind: "completed", reason: "error", message: "PRIVATE" }
  ]) await send("voiceIntuition", { venue: "stream", atMs: Date.now(), ...event });
  for (const text of ["強さ 2.30", "聞き取った", "思考を保留", "沈黙を選択", "咳と判定", "見送り", "合流", "失効", "応答に失敗"]) {
    await expect(feed).toContainText(text);
  }
  await expect(feed).not.toContainText("PRIVATE");
  assert.equal(await conversation.innerText(), before);
  await noOverflow();
  await shot("log");
  assert.deepEqual(errors, []);
  await page.close();
  console.log(width, height, "passed");
}

try {
  for (const [width, height] of [[1280, 800], [480, 800]]) await verify(width, height);
} finally {
  await browser.close();
}
