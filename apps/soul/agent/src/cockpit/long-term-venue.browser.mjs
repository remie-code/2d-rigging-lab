// Run directly with Node. The browser uses real HTTP + EventSource on a
// loopback-only test Cockpit. All diary, model, Discord and device data is synthetic.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { eightLines, launch } from "./long-term-venue-fixture.mjs";

const root = new URL("../../../../../", import.meta.url);
const { chromium, expect } = createRequire(new URL("apps/editor/package.json", root))("@playwright/test");
const output = fileURLToPath(new URL("tmp/cockpit-long-term-venue/", root));
await mkdir(output, { recursive: true });
process.chdir(output);
const log = join(output, "chromium.log");
const browser = await chromium.launch({
  args: ["--disable-gpu", "--disable-background-networking", "--log-file=" + log],
  env: { ...process.env, CHROME_LOG_FILE: log }
});
after(() => browser.close());

for (const venue of ["stream", "discord"]) {
  test(venue + " の設定を実画面から保存し、照合・検索・無言終了と故障を SSE で確認", async t => {
    const { url, state, open, say, occurrence } = await launch(t, {
      indexHtmlPath: fileURLToPath(new URL("cockpit.html", import.meta.url)),
      listAudioDevicesImpl: async () => ({ devices: [] })
    });
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
    await open(venue);
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
    const errors = [];
    const posts = [];
    const endpoint = url + "/api/long-term-intuition";
    const settings = async () => {
      const response = await fetch(endpoint);
      assert.equal(response.status, 200);
      return response.json();
    };
    const tab = name => page.locator("#cockpit-settings-tab-" + name).click();
    const prepare = async () => {
      await tab(venue === "stream" ? "prepare" : "discord");
      // 感度は「詳細設定」にたたんでいる。
      const more = page.locator(venue === "stream" ? ".prepare-more" : ".discord-more");
      if (!await more.evaluate(node => node.open)) await more.locator("summary").click();
    };
    const shot = name => page.screenshot({ path: join(output, venue + "-" + name + ".png") });
    const control = suffix => page.locator("#" + venue + "-long-term-intuition-" + suffix);
    const toggle = control("enabled"), field = control("threshold"), status = control("status");
    const rows = page.locator(".feed-scroll .intuition-marker");
    const gate = Promise.withResolvers();
    try {
      page.setDefaultTimeout(7000);
      page.on("pageerror", error => errors.push(error.message));
      page.on("response", response => {
        if (!response.ok()) errors.push([response.status(), new URL(response.url()).pathname]);
      });
      await page.route("**/*", route => {
        const request = route.request();
        if (new URL(request.url()).origin !== url) {
          errors.push("external request");
          return route.abort();
        }
        if (request.method() === "POST" && request.url() === endpoint) posts.push(request.postDataJSON());
        return route.continue();
      });
      await page.routeWebSocket("**/*", socket => {
        errors.push("unexpected WebSocket");
        return socket.close();
      });
      const [events] = await Promise.all([page.waitForResponse(url + "/api/events"), page.goto(url)]);
      assert.equal(events.status(), 200);
      assert.match(events.headers()["content-type"], /^text\/event-stream/);
      await page.locator("#cockpit-settings-trigger").click();
      await prepare();
      await expect(toggle).toBeChecked();
      await expect(toggle).toHaveAccessibleDescription(/直近8発言.*120秒未満.*連続6文/);
      await expect(status).toContainText("稼働中");
      await expect(field).toHaveValue("0.70");

      // The same synthetic ranking is below 1 and above .925.
      const save = async value => {
        await field.fill(value);
        await page.locator(".intuition-threshold:visible button").click();
        await expect(page.locator(".intuition-threshold:visible")).toContainText("保存済み");
        await expect(field).toBeEnabled();
        const { longTermIntuition } = await settings();
        assert.deepEqual(longTermIntuition[venue], { enabled: true, threshold: Number(value) });
        assert.deepEqual(longTermIntuition[venue === "stream" ? "discord" : "stream"], { enabled: true, threshold: .7 });
      };
      await save("1");
      await expect(status).toContainText("稼働中");
      await tab("log");
      const lines = eightLines("比較用の最初", "比較用の続き");
      say(...lines.slice(0, 7));
      await expect(rows.filter({ hasText: "7/8 発言" })).toHaveCount(1);
      assert.equal(state.matches.length, 0);
      say(lines[7]);
      await expect(rows.filter({ hasText: "照合開始 ・ 8/8 発言" })).toHaveCount(1);
      await expect(rows.filter({ hasText: "発生なし（閾値未満）" })).toHaveCount(1);
      assert.equal(state.inputs.length, 0);
      assert.equal(state.queries.length, 0);
      await shot("below-threshold");

      await prepare();
      state.waitRefresh = gate.promise;
      await save("0.925");
      await expect(status).toHaveText("準備中");
      gate.resolve();
      await expect(status).toContainText("稼働中");
      await expect(field).toHaveValue("0.925");
      await shot("ready");
      await tab("log");
      state.recallResult = { found: true, summary: "青い折り紙を川に浮かべた。" };
      state.reply = () => state.inputs.length === 1 ? "<recall 紙の船>" : "<silent>";
      say(...eightLines("最初", "続き"));
      await expect(rows.filter({ hasText: "発声なし（沈黙）" })).toHaveCount(2);
      const entries = (await rows.allTextContents()).join("\n");
      for (const text of ["候補 #1", "直観が発生", "本人が一節を受領（単独）", "検索を依頼", "検索開始",
        "検索結果あり", "本人が検索結果を受領"]) assert.ok(entries.includes(text), text);
      assert.deepEqual(state.queries, ["紙の船"]);
      assert.equal(state.inputs.length, 2);
      assert.ok(state.inputs[0].includes(occurrence.excerpt));
      assert.ok(state.inputs[1].includes(state.recallResult.summary));
      assert.deepEqual(state.spoken, []);
      const received = state.events.find(event => event.kind === "recall" && event.phase === "received");
      const request = state.events.find(event => event.kind === "recall" && event.phase === "requested");
      assert.ok(Number.isSafeInteger(request.requestId) && Number.isSafeInteger(received.occurrenceId));
      assert.equal(received.requestId, request.requestId);
      assert.equal(received.occurrenceId, state.events.find(event => event.kind === "occurred").occurrenceId);
      // The existing recall-step row can display the request. The new diagnostic rows cannot.
      for (const text of [entries, JSON.stringify(state.events)]) {
        assert.doesNotMatch(text, /紙の船|青い折り紙|葉っぱ|最初|続き/);
      }
      await shot("silent");

      await prepare();
      await toggle.click();
      await expect(toggle).not.toBeChecked();
      await expect(status).toContainText("停止（設定 OFF）");
      assert.equal((await settings()).longTermIntuition[venue].enabled, false);
      state.indexFailure = true;
      await toggle.click();
      await expect(toggle).toBeChecked();
      await expect(status).toHaveText("故障（索引の更新に失敗）");
      await expect(field).toHaveValue("0.925");
      assert.deepEqual((await settings()).longTermIntuition[venue], { enabled: true, threshold: .925 });
      await shot("failure");
      await tab("log");
      await expect(page.locator(".feed-scroll .feed-failure").filter({ hasText: "索引の更新に失敗" })).toHaveCount(1);
      assert.deepEqual(posts, [
        { venue, threshold: 1 }, { venue, threshold: .925 }, { venue, enabled: false }, { venue, enabled: true }
      ]);
      assert.deepEqual(errors, []);
    } finally {
      gate.resolve();
      await page.close();
    }
  });
}
