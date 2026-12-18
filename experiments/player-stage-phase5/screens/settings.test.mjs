import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPlayer } from "./build.mjs";
import { run } from "./capture.mjs";
import { install } from "./renderer-bridge.mjs";
import { setup } from "./settings-bridge.mjs";

const labels = { characters: "キャラクター", tracking: "トラッキング", motion: "動きの調整",
  framing: "構図・配信枠", outputs: "外部連携", diagnostics: "診断", partner: "動きの調整" };
const selectors = { title: "[data-testid=player-titlebar]", stage: "[data-testid=player-stage]",
  nav: ".settings-sidebar", body: "[data-testid=settings-body]", heading: "[data-testid=settings-body] h1",
  selected: "[data-testid=settings-nav] [aria-current=page]", action: "[data-probe=action]" };
const role = (root, type, name) => root.getByRole(type, { name, exact: true });
const button = (root, name) => role(root, "button", name);
const toggle = (page, name) => role(page, "switch", name);
const field = (page, name) => page.getByLabel(name, { exact: true });
const click = (page, name) => button(page, name).click();
const summary = (page, name) => page.locator("summary").filter({ hasText: name }).click();
const calls = page => page.evaluate(() => window.probe.operations);
const shown = (page, text) => page.getByText(text, { exact: true }).waitFor();
const check = async (page, name, expected) => {
  assert.equal(await toggle(page, name).getAttribute("aria-checked"), String(expected), name);
};
async function navigate(page, id) {
  await click(page.getByTestId("settings-nav"), labels[id]);
  await role(page.getByTestId("settings-body"), "heading", labels[id]).waitFor();
  assert.equal(await page.locator(selectors.selected).innerText(), labels[id]);
}

const actions = {
  characters: page => button(page, "キャラクターを追加"),
  tracking: page => toggle(page, "動きを左右反転"),
  framing: page => button(page, "配信枠を適用"),
  outputs: page => toggle(page, "Spout2"),
  diagnostics: page => page.getByRole("button", { name: /秒間計測/ }),
  motion: page => field(page, "調整する部位"),
  partner: page => field(page, "調整する仕草")
};

const tests = {};
tests.characters = async (page, partner) => {
  const dialog = page.getByRole("dialog");
  const submit = () => dialog.locator("button[type=submit]").click();
  const expected = ["addCharacter", "renameCharacter", "register 3d", "removeCharacter"];
  await click(page, "キャラクターを追加");
  assert.ok(await dialog.locator("button[type=submit]").isDisabled());
  await field(dialog, "キャラクター名").fill("テスト");
  await submit();
  await click(page, "テストの名前を変更");
  await field(dialog, "キャラクター名").fill("カナ");
  await submit();
  const added = page.locator(".roster-person").filter({ hasText: "カナ" });
  await click(added, "モデルを追加");
  await role(dialog, "radio", "3D").check();
  await field(dialog, "モデル名").fill("冬服");
  await submit();
  await click(dialog, "キャンセル");
  await click(page, "カナのその他の操作");
  await click(dialog, "登録を解除");
  await submit();
  await added.waitFor({ state: "hidden" });
  await click(page, "一覧を更新");
  await click(page, "2Dを開く");
  await click(page, "モデル情報・差分");
  assert.match(await dialog.innerText(), /描画要素 42\s+メッシュ 16/);
  for (const name of ["青", "リボン"]) {
    await click(dialog, name);
    assert.equal(await button(dialog, name).getAttribute("aria-pressed"), "true");
  }
  await click(dialog, "モデルの既定値に戻す");
  assert.equal(await button(dialog, "白").getAttribute("aria-pressed"), "true");
  await page.keyboard.press("Escape");
  expected.push("open directory", "singleSelect", "multiToggle", "reset variants");
  await page.evaluate(() => window.probe.fixtures.selection.set({ errorMessage: "切替失敗" }));
  await page.getByRole("alert").filter({ hasText: /要求.*表示.*保存/ }).waitFor();
  await click(page, "再試行");
  await page.getByRole("alert").filter({ hasText: /要求.*表示.*保存/ }).waitFor({ state: "hidden" });
  expected.push("selection retry");
  const model = partner ? "冬服" : "春服";
  await click(page, model + "のその他の操作");
  await click(dialog, "参照先を変更");
  await submit();
  await click(dialog, "キャンセル");
  await click(page, "アオイのその他の操作");
  await click(dialog, "画像を設定");
  await submit();
  await click(dialog, "キャンセル");
  await click(page, "アオイのその他の操作");
  await click(dialog, "画像を解除");
  await submit();
  await dialog.waitFor({ state: "hidden" });
  expected.push("relocate", "chooseThumbnail", "clearThumbnail");
  if (partner) {
    const owner = page.locator(".roster-heading > button[aria-expanded]").filter({ hasText: "アオイ" });
    if (await owner.getAttribute("aria-expanded") === "false") await owner.click();
    await shown(page, "本人のみ再生可");
    assert.equal(await button(page, "夏服に切り替える").count(), 0);
  } else {
    await click(page, "夏服に切り替える");
    await shown(page.getByTestId("player-identity"), "3D");
    await navigate(page, "framing");
    assert.equal(await page.locator("summary").filter({ hasText: "ステージウィンドウとPNG撮影" }).count(), 0);
    await click(page, "3Dプレビューを表示");
    await navigate(page, "motion");
    await click(page, "トラッキングを開く");
    await click(page, "正面に合わせる");
    await page.evaluate(async () => {
      const { profile } = window.probe.fixtures;
      profile.set({ threeDCalibration: { ...(await profile.api.getStatus()).threeDCalibration,
        phase: "read-failed", valid: false, canLookForward: false } });
    });
    await shown(page, /別のプロファイルか一時既定/);
    assert.ok(await button(page, "正面に合わせる").isDisabled());
    await navigate(page, "characters");
    await click(page, "春服に切り替える");
    await shown(page.getByTestId("player-identity"), "2D");
    expected.push("select a3", "focusStage", "lookForward", "select a2");
  }
  return expected;
};

tests.framing = async page => {
  const margin = field(page, "左右の余白");
  const height = field(page, "出力解像度");
  await click(page, "中央に戻す");
  await shown(page, /X 0\s+Y 0\s+倍率 120%/);
  await click(page, "初期位置に戻す");
  await shown(page, /X 0\s+Y 0\s+倍率 100%/);
  await margin.selectOption("1260");
  await click(page, "元に戻す");
  assert.equal(await margin.inputValue(), "1080");
  await margin.selectOption("1440");
  await height.selectOption("960");
  await navigate(page, "characters");
  await navigate(page, "framing");
  assert.equal(await margin.inputValue(), "1440");
  assert.equal(await height.inputValue(), "960");
  assert.deepEqual(await calls(page), ["centerModel", "resetView"]);
  await page.evaluate(() => window.probe.fixtures.outputs.set({ frameError: "読込失敗" }));
  await click(page, "配信枠を再読込");
  await click(page, "配信枠を適用");
  assert.deepEqual(await page.evaluate(async () => (await window.runtimePlayer.outputs.getStatus()).frame),
    { logicalWidth: 1440, logicalHeight: 1920, pixelWidth: 720, pixelHeight: 960 });
  await summary(page, "ステージウィンドウとPNG撮影");
  for (const name of ["配置モード", "クリック透過", "配置モード", "常に最前面"]) {
    await toggle(page, name).click();
    await check(page, name, true);
    if (name === "クリック透過") await check(page, "配置モード", false);
    if (name === "配置モード") await check(page, "クリック透過", false);
  }
  for (const name of ["タイトルをコピー", "PNGを撮影", "保存先を開く"]) await click(page, name);
  await page.evaluate(async () => {
    const { stage } = window.probe.fixtures;
    stage.set({ persistence: { ...(await stage.api.getStatus()).persistence, status: "save-failed" } });
  });
  await click(page, "再試行");
  await page.locator(".settings-save[data-state=saved]").waitFor();
  return ["centerModel", "resetView", "retry frame", "frame", "arrangeModeEnabled", "clickThroughEnabled",
    "arrangeModeEnabled", "alwaysOnTopEnabled", "copyWindowTitle", "PNG", "folder", "retry window"];
};

async function masked(page, label, value) {
  const input = field(page, label);
  assert.match(await input.inputValue(), /^•+$/);
  await click(page, label + "を表示");
  assert.equal(await input.inputValue(), value);
  await click(page, label + "を隠す");
  assert.match(await input.inputValue(), /^•+$/);
  await click(page, label + "をコピー");
}

tests.outputs = async (page, partner) => {
  const expected = ["clipboard", "clipboard", "spout2 false", "browser false", "retry spout2", "retry browser"];
  await click(page, "送信名をコピー");
  await masked(page, "ソースURL", "https://fixture.invalid/source");
  await toggle(page, "Spout2").click();
  await check(page, "Spout2", false);
  await check(page, "Browser Source", true);
  await toggle(page, "Browser Source").click();
  await navigate(page, "characters");
  await navigate(page, "outputs");
  await check(page, "Browser Source", false);
  await page.evaluate(() => window.probe.changeOutputs("bothFail"));
  for (const name of ["Spout2", "Browser Source"]) {
    await click(page, name + "を再試行");
    await check(page, name, true);
  }
  if (partner) {
    await masked(page, "Channel URL", "ws://fixture.invalid/channel");
    await toggle(page, "起動時に待受を開始").click();
    await check(page, "起動時に待受を開始", false);
    await click(page, "待受を停止");
    await click(page, "待受を開始");
    await page.evaluate(() => window.probe.fail());
    await click(page, "待受を再試行");
    expected.push("clipboard", "auto false", "stop", "open", "open");
  } else {
    assert.equal(await toggle(page, "起動時に待受を開始").count(), 0);
    await page.evaluate(() => window.probe.fixtures.selection.set(window.probe.fixtures.chosen("a3")));
    await shown(page, /3Dでは透明/);
  }
  await summary(page, "OBSの設定と接続情報");
  await click(page, "診断を開く");
  await field(page, "計測対象").waitFor();
  return expected;
};

tests.diagnostics = async (page, partner) => {
  const expected = [];
  for (const [target, seconds] of [["native-stage", "10"], ["browser-source", "30"], ["both", "10"]]) {
    await field(page, "計測対象").selectOption(target);
    await field(page, "計測時間").selectOption(seconds);
    await click(page, seconds + "秒間計測");
    assert.ok(await field(page, "計測対象").isDisabled());
    await click(page, "計測を停止");
    await summary(page, "結果プレビュー");
    await click(page, "結果をコピー");
    expected.push("clipboard");
    await click(page, "クリア");
    assert.ok(await button(page, "結果をコピー").isDisabled());
  }
  for (const name of ["フレーム処理時間", "モデル情報", "接続情報"]) await summary(page, name);
  if (partner) {
    await page.evaluate(() => window.probe.fixtures.channel.set({
      updatedAtIso: new Date().toISOString(),
      activeOverlays: [{ slotId: "smile", value: 0.75, remainingTtlMs: 10000 }],
      recentEvents: Array.from({ length: 20 }, (_, id) => ({ id, kind: id ? "connected" : "rejected", code: "invalid" }))
    }));
    await shown(page, /smile = 0.75/);
    assert.equal(await page.locator(".settings-scroll ol li").count(), 20);
    await shown(page, /拒否.*invalid/);
  } else {
    await summary(page, "入力診断");
    await click(page, "入力診断をコピー");
    expected.push("copy input", "clipboard");
    await page.evaluate(() => window.probe.fixtures.selection.set(window.probe.fixtures.chosen("a3")));
    assert.ok(await field(page, "計測対象").isDisabled());
    await summary(page, "接続情報");
    await summary(page, "入力診断");
    await click(page, "入力診断をコピー");
    expected.push("copy input", "clipboard");
  }
  return expected;
};

tests.tracking = async page => {
  await click(page, "正面に合わせる");
  await page.evaluate(() => { window.probe.failSave = true; });
  await toggle(page, "動きを左右反転").click();
  await page.locator(".settings-save[data-state=save-error]").waitFor();
  await click(page, "再試行");
  await page.locator(".settings-save[data-state=saved]").waitFor();
  await page.evaluate(() => window.probe.fixtures.preferences.set({ saveState: "read-error" }));
  await page.locator(".settings-save[data-state=read-error]").waitFor();
  await click(page, "再試行");
  await toggle(page, "起動時に自動接続").click();
  await navigate(page, "characters");
  await navigate(page, "tracking");
  await check(page, "動きを左右反転", false);
  await check(page, "起動時に自動接続", false);
  const profile = field(page, "プロファイル");
  for (const id of ["temporary", "saved:demo"]) {
    await profile.selectOption(id);
    assert.equal(await profile.inputValue(), id);
  }
  const expected = ["lookForward", "preferences motionMirror", "retry preferences", "reload preferences",
    "preferences autoReceive", "temporary", "profile"];
  for (const [name, part] of [["不足分のみ調整", "missing-only"], ["頭の位置（左右）を再調整", "head-position-left-right"],
    ["頭の位置（前後）を調整", "head-position-near-far"]]) {
    await click(page, "調整する");
    await click(page, name);
    await click(page, "調整を取り消す");
    expected.push("calibrate " + part, "cancel");
  }
  await click(page, "調整する");
  await click(page, "全項目を調整");
  await field(page, "プロファイル名").fill("テスト用");
  for (const name of ["記録", "次へ", "記録", "保存"]) await click(page, name);
  await click(page, "接続設定");
  const dialog = page.getByRole("dialog");
  const port = field(dialog, "受信ポート");
  assert.ok(await port.isDisabled());
  await click(dialog, "閉じる");
  await page.getByTestId("tracking-receive").click();
  await click(page, "接続設定");
  await port.fill("65536");
  assert.ok(await button(dialog, "適用").isDisabled());
  await port.fill("52043");
  await field(dialog, "iPhone の IP アドレス").fill("192.0.2.5");
  await click(dialog, "適用");
  await page.getByTestId("tracking-receive").click();
  await shown(page, "受信待ち");
  await page.evaluate(() => window.probe.fail());
  await shown(page, "受信失敗");
  await page.getByTestId("tracking-receive").click();
  expected.push("calibrate full", "sample", "next", "sample", "finish", "disconnect",
    "preferences receivePort,iphoneHost", "connect", "connect");
  return expected;
};

async function adjust(page, labels) {
  for (const label of labels) {
    const slider = role(page, "slider", label);
    const before = Number(await slider.inputValue());
    await slider.press("ArrowRight");
    assert.ok(Number(await slider.inputValue()) > before, label);
  }
}

async function retryTuning(page, key) {
  await page.evaluate(key => window.probe.fixtures[key].set({
    profileStatus: { kind: "save-failed", warningMessages: ["保存失敗"] }
  }), key);
  await click(page, "再試行");
  await page.locator(".settings-save[data-state=saved]").waitFor();
}

async function physics(page) {
  const labels = ["揺れの強さ", "長さ", "揺れ幅の上限", "減衰", "重力"];
  await role(page, "tab", "揺れもの").click();
  await adjust(page, labels);
  await toggle(page, "この部位の揺れを有効にする").click();
  await summary(page, "入出力の詳細");
  await shown(page, /入力.*顔の向き/);
  await click(page, "この部位を初期値に戻す");
  await check(page, "この部位の揺れを有効にする", true);
  assert.equal(await role(page, "slider", "揺れの強さ").inputValue(), "1");
  await retryTuning(page, "dynamics");
  return [...Array(6).fill("physics"), "reset physics", "retry physics"];
}

async function keyboardTabs(page, names) {
  await role(page, "tab", names[0]).focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  assert.equal(await page.locator("[role=tab]:focus").innerText(), names[0]);
  for (const name of [...names.slice(1), names[0]]) {
    await page.keyboard.press("ArrowRight");
    await page.locator('[role=tab][aria-selected=true]').filter({ hasText: name }).waitFor();
    await page.getByRole("slider").first().waitFor();
    await page.locator('[role=tab][aria-selected=true]:focus').filter({ hasText: name }).waitFor();
  }
}

tests.motion = async page => {
  const expected = await physics(page);
  const part = field(page, "調整する部位");
  await role(page, "tab", "表情").click();
  await toggle(page, "この部位だけ反転").click();
  await adjust(page, ["動きの強さ"]);
  await toggle(page, "母音に合わせて口を動かす").click();
  await check(page, "母音に合わせて口を動かす", false);
  await toggle(page, "この部位を有効にする").click();
  assert.ok(await role(page, "slider", "動きの強さ").isDisabled());
  await click(page, "この部位を初期値に戻す");
  await check(page, "この部位だけ反転", false);
  await summary(page, "すべての部位の割当");
  await click(page, "自動割当に戻す");
  await retryTuning(page, "mapping");
  expected.push("slot", "slot", "vowels", "slot", "slot", "reset mapping", "retry mapping");
  await role(page, "tab", "体の動き").click();
  await part.selectOption("body-z");
  for (const label of ["頭の傾きを反転", "横移動を反転"]) await toggle(page, label).click();
  await adjust(page, ["頭の傾きの強さ", "横移動の強さ", "体の遅れ"]);
  expected.push(...Array(5).fill("slot"));
  await part.selectOption("horizontal");
  await adjust(page, ["横移動の強さ", "横移動の上限"]);
  await toggle(page, "水平移動を反転").click();
  await part.selectOption("response");
  await adjust(page, ["不感帯", "反応の速さ"]);
  await part.selectOption("scale");
  await shown(page, /奥行きの校正.*未設定/);
  // 0.07 and 0.14 become non-integral doubles when multiplied by 100.
  // Each right-arrow step must dispatch a single update, even across these values.
  const strengths = Array.from({ length: 8 }, (_, i) => (7 + i) / 100);
  await adjust(page, [...strengths.map(() => "拡大・縮小の強さ"), "拡大・縮小の上限"]);
  await toggle(page, "奥行きの反応を反転").click();
  await toggle(page, "頭の位置にステージを追従させる").click();
  for (const patch of [{ horizontal: { strengthPx: 85 } }, { horizontal: { limitPx: 125 } },
    { horizontal: { invert: true } }, { deadZone: 0.04 }, { reaction: 8.5 },
    ...strengths.map(strength => ({ scale: { strength } })),
    { scale: { limit: 0.11 } }, { scale: { invert: true } }, { enabled: false }])
    expected.push("stage motion " + JSON.stringify(patch));
  await click(page, "トラッキングで校正");
  await field(page, "プロファイル").waitFor();
  await navigate(page, "motion");
  await keyboardTabs(page, ["表情", "体の動き", "揺れもの"]);
  return expected;
};

tests.partner = async page => {
  const expected = [];
  for (const [part, labels] of [["gaze", ["カメラ目線", "視線を移す頻度", "視線を留める時間"]],
    ["blink", ["まばたきの頻度", "リズムの規則性", "まぶたの開閉", "二度まばたき"]],
    ["head", ["頭の揺れ", "視線への追従"]], ["posture", ["体の揺れ", "座り直す頻度"]],
    ["stagePresence", ["移動の強さ"]]]) {
    await field(page, "調整する仕草").selectOption(part);
    await adjust(page, labels);
    expected.push(...labels.map(() => "tone"));
  }
  await toggle(page, "姿勢に合わせてステージ上を移動").click();
  await check(page, "姿勢に合わせてステージ上を移動", false);
  await field(page, "調整する仕草").selectOption("gaze");
  await click(page, "視線の設定を初期値に戻す");
  assert.equal(await role(page, "slider", "カメラ目線").inputValue(), "0.5");
  await retryTuning(page, "physiology");
  await role(page, "tab", "口の動き").click();
  await adjust(page, ["発音の明瞭さ"]);
  expected.push("presence", "reset section", "retry physiology", "tone");
  expected.push(...await physics(page));
  await keyboardTabs(page, ["揺れもの", "ふだんの仕草", "口の動き"]);
  return expected;
};

function additionalCases(files, failures) {
  function extra(id, state, change, verify) {
    const base = settingsCase(id, false, files, failures);
    return { ...base, state,
      async prepare(page) {
        await base.prepare(page);
        await change(page);
        await page.mouse.move(1, 1);
        await actions[id](page).evaluate(node => node.setAttribute("data-probe", "action"));
        assert.ok(await page.locator(".settings-scroll").evaluate(node => node.scrollWidth <= node.clientWidth));
      },
      async verify(page) { await verify(page); return calls(page); }
    };
  }
  return [
    extra("framing", "未適用", async page => {
      await field(page, "左右の余白").selectOption("1440");
      assert.ok(await actions.framing(page).isEnabled());
      assert.deepEqual(await calls(page), []);
    }, async page => {
      await actions.framing(page).press("Enter");
      assert.deepEqual(await calls(page), ["frame"]);
    }),
    extra("diagnostics", "10秒完了・描画標本なし", async page => {
      await page.clock.install();
      await click(page, "10秒間計測");
      await page.clock.fastForward(10000);
      await button(page, "クリア").waitFor();
      assert.ok(await button(page, "結果をコピー").isEnabled());
    }, async page => {
      await click(page, "クリア");
      assert.ok(await button(page, "結果をコピー").isDisabled());
    }),
    extra("characters", "空名簿", async page => {
      await page.evaluate(() => {
        const { list, changes, selection } = window.probe.fixtures;
        Object.assign(list, { characters: [], models: [], revision: 2 });
        selection.set({ requestedModelId: null, selectedModelId: null, displayedModelId: null, displayedKind: null, savedModelId: null });
        changes.set({});
      });
      await shown(page, /人物を登録してください/);
    }, async page => {
      await actions.characters(page).press("Enter");
      await page.getByRole("dialog").waitFor();
      await page.keyboard.press("Escape");
      await page.locator("[data-probe=action]:focus").waitFor();
    }),
    extra("characters", "同名・長文・150人", async page => {
      await page.evaluate(() => {
        const { list, changes } = window.probe.fixtures;
        list.characters[0].name = list.characters[1].name = "長い名前".repeat(12) + "A".repeat(90);
        list.models[0].name = "春服".repeat(65);
        for (let i = 2; i < 150; i++) list.characters.push({ characterId: "test" + i, name: "人物" + i });
        list.revision++;
        changes.set({});
      });
      await shown(page.getByTestId("player-identity"), /長い名前.*\(1\)/);
      assert.equal(await page.locator(".roster-person").count(), 150);
    }, async page => {
      const last = button(page, "人物149の名前を変更");
      await last.press("Enter");
      assert.equal(await field(page.getByRole("dialog"), "キャラクター名").inputValue(), "人物149");
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await page.locator(".roster-person:last-child .roster-heading button:focus").waitFor();
    })
  ];
}

function settingsCase(id, partner, files, failures, scale = 1, compact = false) {
  const state = partner ? "相方" : "本人";
  return {
    id, state, partner, files, install, setup, selectors, scale, ...compact ? { size: [820, 560] } : {},
    async prepare(page) {
      page.setDefaultTimeout(3000);
      page.on("pageerror", e => console.error(id, e.message.slice(0, 140)));
      try {
        await page.getByTestId("player-identity").getByText(partner ? "ヒナ" : "アオイ", { exact: true }).waitFor();
        assert.deepEqual(await page.getByTestId("settings-nav").getByRole("button").allInnerTexts(),
          Object.values(labels).slice(0, 6).filter(label => !partner || label !== labels.tracking));
        await navigate(page, id);
        if (id === "motion") await role(page, "tab", "揺れもの").click();
        if (id === "partner") await field(page, "調整する仕草").selectOption({ label: "視線" });
        await page.mouse.move(1, 1);
        await actions[id](page).evaluate(node => node.setAttribute("data-probe", "action"));
        if (compact) await actions[id](page).scrollIntoViewIfNeeded();
        assert.doesNotMatch(await page.locator("body").innerText(), /https?:|wss?:|token=|[A-Z]:\\/i);
        assert.ok(await page.locator(".settings-scroll").evaluate(node => node.scrollWidth <= node.clientWidth + 1));
      } catch (e) { failures.push([id, state, "navigation", e.message.slice(0, 300)]); }
    },
    async verify(page) {
      try {
        if (compact || scale !== 1) {
          const action = page.locator(selectors.action);
          const scrollTop = await page.locator(".settings-scroll").evaluate(node => node.scrollTop);
          if (id === "framing") await field(page, "左右の余白").selectOption("1260");
          await action.focus();
          assert.ok(await action.evaluate(node => document.activeElement === node));
          await page.keyboard.press("Shift+Tab");
          await page.keyboard.press("Tab");
          assert.ok(await action.evaluate(node => document.activeElement === node));
          return { scrollTop, focus: true };
        }
        const expected = await tests[id](page, partner);
        assert.deepEqual(await calls(page), expected);
      } catch (e) { failures.push([id, state, "operations", e.message.slice(0, 450)]); }
      return calls(page);
    }
  };
}

test("settings navigation and operations with simulated IPC", async () => {
  const { files } = await buildPlayer();
  const failures = [];
  const cases = Object.keys(labels).map(id => settingsCase(id, id === "partner", files, failures));
  for (const id of ["characters", "framing", "outputs", "diagnostics"]) cases.push(settingsCase(id, true, files, failures));
  if (process.env.PHASE5_SCREEN_MATRIX === "states") {
    cases.splice(0, cases.length, ...["characters", "framing", "diagnostics"].map(id =>
      ({ ...settingsCase(id, false, files, failures), verify: undefined })), ...additionalCases(files, failures));
  }
  if (process.env.PHASE5_SCREEN_MATRIX === "1") {
    const baseline = cases.slice();
    for (const scale of [1, 1.25, 1.5]) for (const compact of [false, true]) {
      if (!compact && scale === 1) continue;
      for (const { id, partner } of baseline) cases.push(settingsCase(id, partner, files, failures, scale, compact));
    }
  }
  const { out, rows } = await run(cases);
  console.log("Settings output", out);
  for (const row of rows) {
    console.log(row.file, row.state, row.id, row.rects.action, row.issues, row.operations);
    if (row.issues.length) failures.push([row.id, row.state, ...row.issues]);
  }
  assert.deepEqual(failures, []);
});
