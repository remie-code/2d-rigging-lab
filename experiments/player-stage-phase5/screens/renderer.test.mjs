import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { buildPlayer } from "./build.mjs";
import { run } from "./capture.mjs";
import { install } from "./renderer-bridge.mjs";

const selector = key => `[data-testid="${key}"]`;
const shared = { title: selector("player-titlebar"), stage: selector("player-stage") };
const compact = {
  ...shared, body: selector("player-body"), identity: selector("player-identity"),
  status: selector("player-connection"), footer: selector("player-footer")
};
const button = (locator, name) => locator.getByRole("button", { name, exact: true });
const displayed = (locator, text) => locator.getByText(text, { exact: true }).waitFor({ state: "visible" });
const calls = page => page.evaluate(() => window.probe.operations);

function mainCase(host, failed = false, scale = 1) {
  return {
    id: host ? "host" : "cohost", state: failed ? "接続・出力失敗" : "通常", scale,
    selectors: { ...compact, ...host ? { action: selector("player-front") + " > button" } : {} },
    async prepare(page) {
      page.setDefaultTimeout(5000);
      await displayed(page.getByTestId("player-identity"), host ? "アオイ" : "ヒナ");
      await displayed(page.getByTestId("player-connection"), host ? "受信中" : "接続済み");
      await displayed(page.getByTestId("player-footer"), (host ? "Spout2" : "Browser Source") + " 出力中");
      assert.equal(await page.getByTestId("player-front").count(), host ? 1 : 0);
      assert.doesNotMatch(await page.locator("body").innerText(), /左右反転|https?:|token=|[A-Z]:\\/i);
      if (failed) {
        await page.evaluate(() => window.probe.fail());
        await displayed(page, host ? "受信失敗" : "待受失敗");
      }
    },
    async verify(page) {
      const line = page.getByTestId("player-connection");
      const front = button(page, "正面に合わせる");
      if (failed) {
        if (host) assert.ok(await front.isDisabled());
        await line.getByRole("button", { name: /再試行/ }).click();
        await displayed(line, host ? "受信待ち" : "接続待ち");
        await page.getByTestId("player-footer").getByRole("button", { name: /再試行/ }).click();
        await displayed(page.getByTestId("player-footer"), (host ? "Spout2" : "Browser Source") + " 出力中");
        const expected = host ? ["connect", "retry spout2"] : ["open", "retry browser"];
        assert.deepEqual(await calls(page), ["restore", ...expected]);
        return calls(page);
      }
      const picker = page.getByRole("button", { name: /人物と姿を選択/ });
      await picker.press("Enter");
      await page.getByRole("dialog").waitFor();
      if (!host) assert.equal(await page.getByRole("dialog").getByText("3D").count(), 0);
      const options = page.locator(".character-option-list button");
      await options.first().focus();
      for (const [key, index] of [["End", -1], ["ArrowDown", 0], ["ArrowUp", -1], ["Home", 0]]) {
        await page.keyboard.press(key);
        assert.ok(await options.nth(index).evaluate(node => document.activeElement === node), key);
      }
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await page.locator(".character-trigger:focus").waitFor();
      if (host) {
        await front.click();
        await displayed(page, "3Dの正面をプロファイルに保存しました。");
        await button(page, "通知を閉じる").click();
        await button(page, "2D").click();
        await displayed(page, "2D・今回のみ");
        await front.click();
        await displayed(page, "今回の正面を合わせました。");
        await button(page, "通知を閉じる").click();
        await button(page, "3D").click();
        await displayed(page, "3D・プロファイルに保存");
      }
      await line.getByRole("button", { name: /停止$/ }).click();
      await displayed(line, "停止中");
      await line.getByRole("button", { name: /開始$/ }).click();
      await displayed(line, host ? "受信待ち" : "接続待ち");
      if (host) assert.ok(await front.isDisabled());
      await page.getByTestId("player-stage").click();
      for (const name of ["設定", "最小化", "終了"]) await button(page, name).click();
      const expected = host ? ["lookForward", "select a2", "lookForward", "select a3", "disconnect", "connect"]
        : ["stop", "open"];
      assert.deepEqual(await calls(page), ["restore", ...expected, "focusStage", "settings", "minimize", "close"]);
      return calls(page);
    }
  };
}

const settings = {
  id: "characters", state: "共通設定窓", commonOnly: true,
  selectors: { ...shared, nav: ".settings-sidebar", body: selector("settings-body"),
    selected: selector("settings-nav") + " [aria-current=page]", heading: selector("settings-body") + " h1" },
  async prepare(page) {
    page.setDefaultTimeout(5000);
    await page.getByTestId("settings-nav").waitFor();
    await page.getByTestId("settings-body").waitFor();
  },
  async verify(page) {
    await page.getByTestId("player-stage").click();
    await button(page, "最小化").click();
    await button(page, "設定を閉じる").click();
    assert.deepEqual(await calls(page), ["focusStage", "minimize", "close"]);
    return calls(page);
  }
};

function variation(host, mode) {
  const base = mainCase(host);
  return {
    ...base, state: mode,
    async prepare(page) {
      await base.prepare(page);
      if (mode === "long") {
        await page.evaluate(() => window.probe.longName());
        await page.getByTestId("player-identity").getByText(/長い名前/).waitFor();
      } else {
        await page.evaluate(mode => window.probe.changeOutputs(mode), mode);
        if (!host) await displayed(page.getByTestId("player-connection"), "接続待ち・一時ポート");
        const summary = page.locator(".player-output-summary");
        await summary.locator(".player-output-route, button").first().waitFor();
        const label = (await summary.innerText()).replace(/\s+/g, " ");
        if (mode === "bothFail") assert.equal(await summary.getByRole("button", { name: /読込失敗/ }).count(), 2);
        if (mode === "oneFails") assert.match(label, /Browser 出力中/);
        if (mode === "bothRunning") {
          assert.match(label, /Spout2 出力中/);
          assert.match(label, /Browser 透過中/);
        }
      }
    },
    async verify(page) {
      const sizes = await page.evaluate(() => {
        const output = document.querySelector(".player-output-summary");
        const line = document.querySelector('[data-testid="player-connection"]');
        const stage = document.querySelector('[data-testid="player-stage"]');
        const fits = [output, line, ...output.children, ...line.children].every(node =>
          node.scrollWidth <= node.clientWidth + 1);
        return { output: output.scrollWidth, connection: line.scrollWidth, fits,
          gap: stage.getBoundingClientRect().left - output.getBoundingClientRect().right };
      });
      console.log(host ? "host" : "cohost", mode, sizes);
      assert.ok(sizes.output <= 232 && sizes.connection <= 408 && sizes.fits && sizes.gap >= 0);
      return sizes;
    }
  };
}

test("product renderer with offline simulated IPC", async () => {
  const { files } = await buildPlayer();
  const cases = [mainCase(true, false, 2), mainCase(false, false, 2), { ...settings, scale: 2 },
    mainCase(true, true), mainCase(false, true), mainCase(true), mainCase(false), settings,
    variation(true, "long"), variation(false, "long"), variation(false, "oneFails"),
    variation(true, "bothFail"), variation(true, "bothRunning")];
  if (process.env.PHASE5_SCREEN_MATRIX === "1") {
    for (const scale of [1.25, 1.5]) for (const host of [true, false]) {
      cases.push(mainCase(host, false, scale), mainCase(host, true, scale), { ...variation(host, "long"), scale });
    }
  }
  const { out, rows } = await run(cases.map(item => ({ ...item, files, install })), { sharePair: true });
  console.log("Renderer output", out);
  const pair = await readFile(join(out, "main.png"));
  assert.deepEqual([pair.readUInt32BE(16), pair.readUInt32BE(20)], [1856, 728]);
  assert.deepEqual(rows.flatMap(row => row.issues.map(issue => [row.id, row.state, issue])), []);
});
