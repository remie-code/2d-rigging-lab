// Run explicitly with Node. The real cockpit page loads from intercepted files,
// and an in-page EventSource fixture replaces all live traffic.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = new URL("../../../../../", import.meta.url);
const { chromium, expect } = createRequire(new URL("apps/editor/package.json", root))("@playwright/test");
const parent = fileURLToPath(new URL("tmp/contextual-neutral-motion/wave-2b/", root));
await mkdir(parent, { recursive: true });
const output = await mkdtemp(join(parent, "cockpit-"));
console.log(output);
process.chdir(output); // Confine Windows Chromium's relative debug.log to this run.
const log = join(output, "chromium.log");
const browser = await chromium.launch({ args: ["--log-file=" + log], env: { ...process.env, CHROME_LOG_FILE: log } });
const game = { attention: "game", focus: "focused", participation: "listening" };
const partner = { attention: "partner", focus: "relaxed", participation: "speaking" };
const audience = { attention: "viewers", focus: "normal", participation: "neither" };

async function verify(experience, width, height) {
  const key = experience + "-" + width;
  const discord = experience === "discord";
  const initial = {
    role: { id: "test", displayName: "テスト役", body: true }, brain: { brain: "codex" },
    stream: { phase: "open", experience, ...(discord && { connection: "joined", vcName: "検証用" }) },
    ears: "listening", selfFire: { enabled: false }, discarded: 0,
    channel: { configured: true, connection: "connected" },
    quota: { codex: { remainingPercent: 100 }, elevenlabs: { remainingPercent: 75 } },
    warnings: [{ id: "a", message: "文字起こしが停止", severity: "alert" }],
    visionHistory: { frameCount: 3, intervalMs: 500 }, bargeIn: { enabled: false },
    neutral: { context: game, delivery: "accepted" },
    transcripts: [{ speaker: "you", displayName: "テスト参加者", text: "次はボス戦だね。", appendedAtMs: Date.now() }]
  };
  const page = await browser.newPage({ viewport: { width, height }, serviceWorkers: "block" });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", e => { errors.push(e.message); console.error(e); });
  await page.addInitScript(() => {
    window.EventSource = class extends EventTarget {
      constructor() { super(); window.events = this; }
      close() {}
    };
  });
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.href === "http://cockpit.invalid/api/kill" && route.request().method() === "POST") {
      return route.abort("failed");
    }
    if (url.origin === "http://cockpit.invalid" && route.request().method() === "GET") {
      if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: await readFile(new URL("cockpit.html", import.meta.url)) });
      if (/^\/(ui|vendor|view-logic)\/[\w./-]+\.mjs$/.test(url.pathname)) {
        return route.fulfill({ contentType: "text/javascript", body: await readFile(new URL("." + url.pathname, import.meta.url)) });
      }
      if (url.pathname === "/api/state") return route.fulfill({ json: initial });
      if (url.pathname.startsWith("/api/")) return route.fulfill({ json: { windows: [], guildName: "テスト用", channels: [] } });
    }
    errors.push(url.href);
    return route.abort();
  });
  const find = selector => page.locator(selector);
  const send = (name, data) => page.evaluate(([name, payload]) =>
    window.events.dispatchEvent(new MessageEvent(name, { data: JSON.stringify(payload) })), [name, data]);
  const shot = suffix => page.screenshot({ path: join(output, key + "-" + suffix + ".png") });
  const status = find(".neutral-status");
  const boxes = () => find(".top-bar, .neutral-slot, .venue-connection, .warn-chip.alert, .cockpit button:visible, .discord-panel select:visible, .discord-panel input:visible").evaluateAll(nodes =>
    nodes.map(node => ({ name: node.classList[0] || node.id || node.tagName, ...node.getBoundingClientRect().toJSON() })));
  await page.goto("http://cockpit.invalid/");
  await expect(status.locator("dd")).toHaveText(["ゲーム画面", "集中", "聞き手", "受理済み"]);
  await expect(find(".status-pill")).toHaveText("聞いてる");
  await expect(find(".venue-connection")).toHaveCount(discord ? 1 : 0);
  if (discord) await expect(find(".discord-server-name")).toHaveText("テスト用");
  await page.evaluate(() => document.fonts.ready);
  const before = await boxes();
  await shot("accepted");
  const measurements = { before };
  for (const [delivery, context, receipt] of [
    ["pending", partner, "確認中"], ["undelivered", game, "未確認"], ["unsupported", audience, "非対応"],
    ["rejected", game, "拒否"], ["bodyless", partner, "体なし"], ["accepted", audience, "受理済み"]
  ]) {
    await send("state", { ...initial, neutral: { context, delivery } });
    await expect(status.locator("dd").last()).toHaveText(receipt);
    measurements[delivery] = await boxes();
    assert.deepEqual(measurements[delivery], before, key + " " + delivery);
    if (delivery === "undelivered") await shot("unconfirmed");
  }
  await page.evaluate(() => window.events.onerror());
  await expect(status.locator("dd")).toHaveCount(0);
  assert.deepEqual(await boxes(), before);
  await send("state", initial);
  await expect(status).toContainText("受理済み");
  await send("state", { ...initial, neutral: null });
  await expect(status.locator("dd")).toHaveCount(0);
  assert.deepEqual(await boxes(), before);
  await send("state", { ...initial, neutral: { context: partner, delivery: "pending" } });
  await send("soul", { state: "speaking" });
  await expect(find(".status-pill")).toHaveText("喋ってる");
  await expect(status.locator("dd")).toHaveText(["相方", "リラックス", "話し手", "確認中"]);
  await send("discard", { reason: "cough", text: "ん", speechProbability: 0.05, discarded: 1 });
  await expect(find(".cough-chip")).toHaveText("咳 ×1");
  assert.deepEqual(await boxes(), before);
  await shot("speaking");
  for (const b of before) assert.ok(b.x >= 0 && b.right <= width && b.bottom <= height, key + " " + JSON.stringify(b));
  const overflow = () => find(".top-bar, .neutral-status dd, .warn-chip.alert, .venue-connection").evaluateAll(nodes =>
    nodes.filter(n => !n.clientWidth || n.scrollWidth > n.clientWidth || n.scrollHeight > n.clientHeight)
      .map(n => [n.className, n.scrollWidth, n.clientWidth]));
  assert.deepEqual(await overflow(), [], key);
  await send("state", { ...initial, killed: true });
  await expect(status.locator("dd")).toHaveCount(0);
  await expect(find(".kill-switch")).toHaveText("復帰");
  assert.deepEqual(await boxes(), before);
  assert.deepEqual(await overflow(), []);
  await shot("killed");
  await send("soul", { state: "idle" });
  if (discord) {
    await send("state", { ...initial, stream: { ...initial.stream, connection: "disconnected" },
      neutral: { context: game, delivery: "undelivered" } });
    await expect(find(".venue-connection")).toContainText("切れた");
    await expect(status).toContainText("未確認");
    await shot("disconnected");
    assert.deepEqual(await overflow(), []);
    const kill = boxes => boxes.find(b => b.name === "kill-switch");
    assert.deepEqual(kill(await boxes()), kill(before));
  }
  await send("state", initial);
  await send("diagnostic", { type: "neutral", event: "decision", message: "ゲーム画面・集中・聞き手" });
  await send("diagnostic", { type: "neutral", event: "gesture", message: "glance（ゲーム画面・集中・聞き手）" });
  await find("#cockpit-settings-trigger").click();
  await find("#cockpit-settings-tab-log").click();
  await expect(find(".neutral-marker .who")).toHaveText(["文脈判定", "仕草開始"]);
  await expect(find(".neutral-marker .text").last()).toContainText("glance");
  await shot("log");
  await page.keyboard.press("Escape");
  if (discord && width === 1200) {
    const disconnected = { ...initial, stream: { ...initial.stream, connection: "disconnected" } };
    const longName = "配信設定確認用の仮の長い名前";
    const long = { ...disconnected, role: { ...initial.role, displayName: longName } };
    const kill = find(".kill-switch");
    const scan = async (name, state) => {
      await send("state", state);
      await expect(find(".venue-connection")).toContainText("切れた");
      await expect(find(".top-name")).toHaveText(state.role.displayName);
      const data = {};
      for (const w of [1501, 1200, 1280, 1366, 1499, 1500, 1600, 1700, 1799, 1800, 1801, 1920]) {
        await page.setViewportSize({ width: w, height: 900 });
        const bar = await find(".top-bar").boundingBox();
        const button = await kill.boundingBox();
        const alert = await find(".warn-chip.alert").boundingBox();
        data[w] = { bar, button, alert };
        if ([1200, 1501, 1800].includes(w)) {
          await page.screenshot({ path: join(output, "discord-" + w + "-" + name + ".png") });
        }
        const id = name + " " + w;
        assert.deepEqual(await overflow(), [], id);
        assert.ok(bar.height === before[0].height && button.x + button.width <= w, id);
        assert.ok(await kill.evaluate(node => {
          const r = node.getBoundingClientRect();
          return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === node;
        }), id);
        if (name.includes("error")) {
          assert.deepEqual(button, measurements.short[w].button, id);
          assert.ok(await find(".kill-error").evaluate(node => node.clientWidth >= node.scrollWidth), id);
        }
      }
      measurements[name] = data;
    };
    await scan("short", disconnected);
    await scan("long", long);
    await kill.click();
    await expect(find(".kill-error")).toContainText("kill error");
    await scan("short-error", disconnected);
    await scan("long-error", long);
  }
  await send("state", { ...initial, stream: { phase: "closed" } });
  await expect(status).toHaveCount(0);
  assert.deepEqual(errors, []);
  await writeFile(join(output, key + ".json"), JSON.stringify(measurements, null, 2));
  console.log(key, before.length, "stable bounds");
  await page.close();
}

try {
  for (const mode of ["stream", "discord"]) {
    await verify(mode, 1200, 800);
    await verify(mode, 1920, 1080);
  }
} finally {
  await browser.close();
}
