// Run from apps/runtime-player with node src/control/motion/tracking-strip.keyboard.mjs.
// An offline browser context with a fresh temporary profile and mock IPC only.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
import { build } from "vite";
import tailwindcss from "@tailwindcss/vite";

const { chromium } = createRequire(new URL("../../../../editor/package.json", import.meta.url))("@playwright/test");
const entry = join(import.meta.dirname, "tracking-fixture.jsx").replaceAll("\\", "/");
const fixture = `
  import React from "react";
  import { createRoot } from "react-dom/client";
  import { TrackingStrip } from "./tracking-strip";
  import { TrackingPage } from "./tracking-page";
  import "../../styles/global.css";
  const events = window.events = [];
  function source(value) {
    const listeners = new Set();
    return {
      async getStatus() { return value; },
      onStatusChanged(fn) { listeners.add(fn); return () => listeners.delete(fn); },
      emit(next) { value = next; for (const fn of listeners) fn(value); }
    };
  }
  const packet = connectionState => ({ connectionState, receivePort: 51028, estimatedFps: 59.88,
    localIpCandidates: ["192.0.2.1"], packetCount: 17, remote: { address: "192.0.2.2", port: 50001 },
    diagnostics: { trackingFrame: { head: { rotationEulerDeg: {} }, blendshapes: {} } } });
  const input = source(packet("idle"));
  const inputPreferences = source({ revision: 1, saveState: "saved", preferences: { receivePort: 51028, iphoneHost: "", motionMirror: true, trackedStance: true, autoReceive: true } });
  const inputProfile = source({ profileMode: "saved", activeProfileId: "saved" });
  input.connect = async (...args) => {
    events.push(["start", ...args]);
    input.emit(packet("receiving"));
    return packet("idle");
  };
  input.disconnect = async () => { events.push(["stop"]); input.emit(packet("idle")); };
  inputProfile.lookForward = async request => {
    events.push(["align", request]);
    return { result: "ok" };
  };
  const handTracking = source({revision: 0, preferences: {enabled: false, cameraId: null},
    saveState: "saved", state: "off", connected: false, message: "手の追跡はオフです" });
  const handEvents = window.handEvents = [];
  handTracking.listCameras = async () => [{id: "mf-id", name: "合成カメラ"}];
  handTracking.update = async patch => {
    handEvents.push(patch);
    const previous = await handTracking.getStatus();
    const preferences = { ...previous.preferences, ...patch };
    const state = preferences.enabled ? "running" : "off";
    handTracking.emit({ ...previous, revision: previous.revision + 1, preferences, connected: true,
      state, message: preferences.enabled ? "追跡中" : "オフ" });
    return handTracking.getStatus();
  };
  handTracking.onPreview = listener => { window.frame = listener; return () => { window.frame = null; }; };
  handTracking.setPreview = async enabled => {
    handEvents.push(enabled);
    if (!enabled) return;
    const preview = document.createElement("canvas").toDataURL("image/jpeg").split(",")[1];
    const side = {arm: [{x:10,y:30},{x:35,y:60},null], hand: []};
    window.frame({preview, width: 300, height: 150, left: side, right: side});
  };
  window.runtimePlayer = { input, inputProfile, inputPreferences, handTracking };
  const root = createRoot(document.querySelector("#root"));
  window.show = (tracking, kind, inputWarning = null) => root.render(<TrackingStrip
    capabilities={{ tracking }} selection={{ status: { displayedModelId: kind, displayedKind: kind, inputWarning } }}
    notify={(message, tone) => events.push(["toast", tone])} />);
  window.settings = (tracking = true, kind = "2d") => root.render(<main className="settings-body" style={{height:"calc(100vh - 40px)"}}>
    <TrackingPage capabilities={{ tracking }} selection={{ status: { displayedModelId: kind, displayedKind: kind } }}
      notify={(message, tone) => events.push(["toast", tone])}/>
  </main>);
  window.show(true, "2d");
`;
const result = await build({
  configFile: false, logLevel: "error", define: { "process.env.NODE_ENV": JSON.stringify("production") },
  esbuild: { jsx: "automatic" },
  plugins: [tailwindcss(), { name: "tracking-fixture", resolveId(id) { if (id.endsWith("tracking-fixture.jsx")) return entry; },
    load(id) { if (id === entry) return fixture; } }],
  build: { write: false, lib: { entry, formats: ["iife"], name: "test" } }
});
const files = result[0].output;
const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--disable-gpu"] });
try {
  const page = await browser.newPage({ offline: true, viewport: { width: 440, height: 332 } });
  page.setDefaultTimeout(4000);
  page.on("pageerror", error => console.error(error));
  await page.setContent('<!DOCTYPE html><html class="player-document"><body><div id="root" style="padding-inline:16px"></div></body></html>');
  await page.addStyleTag({ content: files.find(file => file.type === "asset" && file.fileName.endsWith(".css")).source });
  await page.addScriptTag({ content: files.find(file => file.type === "chunk").code });
  const receive = page.getByTestId("player-connection");
  const front = page.getByTestId("player-front");
  const button = front.getByRole("button");
  await receive.getByRole("button", { name: "開始" }).waitFor();
  assert(await button.isDisabled());
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "開始");
  await page.keyboard.press("Enter");
  await receive.getByText("60 fps").waitFor();
  await page.keyboard.press("Tab");
  assert(await button.evaluate(el => el.matches(":focus-visible")));
  await page.keyboard.press("Space");
  await page.waitForFunction(() => window.events.length >= 3);
  await page.evaluate(() => {
    window.show(true, "3d");
    window.runtimePlayer.inputProfile.emit({ activeProfileId: "saved", threeDCalibration: {
      generation: 8, profileId: "saved", phase: "ready", canLookForward: true, tracking: "tracked"
    } });
  });
  await front.getByText("3D・プロファイルに保存").waitFor();
  await page.evaluate(() => window.show(true, "3d", "delayed"));
  await receive.getByRole("alert", { name: /3D入力が遅れています/ }).waitFor();
  assert(await receive.evaluate(el => el.clientWidth === 408 && el.offsetHeight === 54 && el.scrollWidth <= el.clientWidth));
  await page.evaluate(() => window.show(true, "3d"));
  await receive.getByText("60 fps").waitFor();
  await button.focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.events.length >= 5);
  await button.focus();
  await page.keyboard.press("Shift+Tab");
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "停止");
  await page.keyboard.press("Space");
  await receive.getByText("停止中").waitFor();
  await page.evaluate(() => window.show(false, "2d"));
  await receive.waitFor({ state: "detached" });
  await page.evaluate(() => window.show(true, "2d"));
  await receive.getByRole("button", { name: "開始" }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.events), [
    ["start"], ["align", { kind: "2d", profileId: "saved" }], ["toast", "success"],
    ["align", { kind: "3d", profileId: "saved", generation: 8 }], ["toast", "success"], ["stop"]
  ]);
  for (const [locator, width, height] of [[receive, 408, 54], [front, 408, 76], [button, 215, 48]]) {
    const box = await locator.boundingBox();
    assert.deepEqual([box.width, box.height], [width, height]);
    assert(await locator.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight));
  }
  console.log("Passed keyboard actions, saved-port start, 2D/3D requests, remount and 408x130 geometry.");
  await checkSettings(page);
} finally {
  await browser.close();
}

async function checkSettings(page) {
  const button = name => page.getByRole("button", { name, exact: true });
  const toggle = name => page.getByRole("switch", { name });
  const dialog = page.getByRole("dialog");
  const select = page.getByRole("combobox", { name: "プロファイル" });
  await page.setViewportSize({ width: 1000, height: 656 });
  await page.evaluate(() => {
    document.querySelector("#root").style.paddingInline = "260px 0";
    const { inputPreferences: prefs, inputProfile: profile } = window.runtimePlayer;
    const saved = { profileId: "saved", displayName: "机での調整", rangeStatus: "calibrated",
      calibrationSections: [{ key: "head-position-left-right", status: "missing" }, { key: "head-position-near-far", status: "missing" }] };
    const state = { activeProfile: saved, activeProfileId: saved.profileId, profiles: [saved], profileMode: "saved",
      storage: { state: "loaded", warningMessages: [] }, calibration: null };
    function publish(patch) {
      Object.assign(state, patch);
      profile.emit({ ...state });
      return { status: { ...state }, result: "ok" };
    }
    window.publish = publish;
    publish({});
    let failure = true;
    prefs.update = async patch => {
      const current = await prefs.getStatus();
      window.events.push(["update", patch]);
      prefs.emit({ revision: current.revision + 1, preferences: { ...current.preferences, ...patch },
        saveState: failure ? "save-error" : "saved" });
      failure = false;
      return current;
    };
    prefs.retrySave = prefs.reload = async () => {
      const current = await prefs.getStatus();
      prefs.emit({ ...current, revision: current.revision + 1, saveState: "saved" });
    };
    profile.useTemporaryDefaults = async () => publish({ temporaryDefaultsActive: true, profileMode: "temporary-defaults", activeProfileId: "temp" });
    profile.setActiveProfile = async ({ profileId }) => publish({ temporaryDefaultsActive: false, profileMode: "saved", activeProfileId: profileId });
    const prompt = (key, ok = false) => ({ key, status: ok ? "ok" : "waiting", sampleCount: Number(ok), requiredSampleCount: 1 });
    profile.startCalibration = async request => {
      window.events.push(["calibrate", request]);
      return publish({ calibration: { sessionId: "test", displayName: "全項目", completedPromptCount: 0,
        currentPrompt: prompt("look-forward"), prompts: [], totalPromptCount: 2, canFinish: false } });
    };
    profile.recordCalibrationSample = async request => {
      window.events.push(["record", request]);
      const current = state.calibration;
      return publish({ calibration: { ...current, currentPrompt: prompt(current.currentPrompt.key, true),
        completedPromptCount: current.completedPromptCount + 1, canFinish: current.completedPromptCount === 1 } });
    };
    profile.advanceCalibrationPrompt = async request => {
      window.events.push(["advance", request]);
      return publish({ calibration: { ...state.calibration, currentPrompt: prompt("smile") } });
    };
    profile.finishCalibration = profile.cancelCalibration = async request => {
      window.events.push(["finish", request]);
      return publish({ calibration: null });
    };
    window.settings();
  });
  await button("開始").waitFor();
  assert.equal(await toggle("手の動きを反映").count(), 0);
  assert.equal(await toggle("立ち姿を連動").count(), 0);
  await page.evaluate(async () => {
    const prefs = window.runtimePlayer.inputPreferences;
    const current = await prefs.getStatus();
    prefs.emit({ ...current, revision: current.revision + 1, saveState: "read-error" });
  });
  await page.getByText("読込失敗", { exact: true }).waitFor();
  assert(await toggle("起動時に自動接続").isDisabled());
  await button("再試行").click();
  await page.getByText("保存済み").waitFor();
  await toggle("起動時に自動接続").click();
  await page.getByText("未保存", { exact: true }).waitFor();
  await button("再試行").click();
  await page.getByText("保存済み").waitFor();
  assert.equal(await toggle("起動時に自動接続").getAttribute("aria-checked"), "false");
  await toggle("動きを左右反転").click();
  await page.waitForFunction(() => document.querySelector('[aria-label="動きを左右反転"]').getAttribute("aria-checked") === "false");
  await button("接続設定").click();
  await dialog.getByText("192.0.2.1").waitFor();
  await dialog.getByLabel("受信ポート").fill("65536");
  assert(await button("適用").isDisabled());
  await dialog.getByLabel("受信ポート").fill("51029");
  await dialog.getByLabel("iPhone の IP アドレス").fill("192.0.2.2");
  await button("適用").click();
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(await page.evaluate(() => window.events.slice(6)), [
    ["update", { autoReceive: false }], ["update", { motionMirror: false }],
    ["update", { receivePort: 51029, iphoneHost: "192.0.2.2" }]
  ]);
  await button("開始").click();
  await button("停止").waitFor();
  await button("接続設定").click();
  assert(await dialog.getByLabel("受信ポート").isDisabled());
  await dialog.getByText("192.0.2.2:50001").waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await select.selectOption("temporary");
  await page.waitForFunction(() => document.querySelector("select").value === "temporary");
  await page.evaluate(() => {
    const profile = window.runtimePlayer.inputProfile;
    const change = profile.setActiveProfile;
    profile.setActiveProfile = () => new Promise(resolve => {
      window.failProfile = async () => {
        profile.setActiveProfile = change;
        resolve({ result: "unavailable", status: await profile.getStatus() });
      };
    });
  });
  await select.selectOption("saved:saved");
  await page.getByText("キャリブレーションを反映中…").waitFor();
  assert.equal(await page.locator('.settings-save[data-state="saved"]').count(), 0);
  await page.evaluate(() => window.failProfile());
  await page.getByText(/未反映.*プロファイル/).waitFor();
  assert.equal(await select.inputValue(), "temporary");
  await select.selectOption("saved:saved");
  await button("調整する").click();
  assert(await button("頭の位置（前後）を調整").isDisabled());
  await button("全項目を調整").click();
  await dialog.getByLabel("プロファイル名").fill("新しい名前");
  await button("記録").click();
  await button("次へ").click();
  await dialog.getByText("笑顔を作る").waitFor();
  await page.keyboard.press("Escape");
  await button("調整を続ける").click();
  assert.equal(await dialog.getByLabel("プロファイル名").inputValue(), "新しい名前");
  await button("記録").click();
  await button("保存").click();
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(await page.evaluate(() => window.events.slice(-5)), [
    ["calibrate", { mode: "full", profileId: "saved" }], ["record", { sessionId: "test" }],
    ["advance", { sessionId: "test" }], ["record", { sessionId: "test" }], ["finish", { sessionId: "test", displayName: "新しい名前" }]
  ]);
  for (const [width, height, sidebar] of [[1000, 656, 260], [820, 560, 208]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(px => { document.querySelector("#root").style.paddingInline = px + "px 0"; }, sidebar);
    const size = await page.locator(".settings-scroll").evaluate(el => [el.clientWidth, el.scrollWidth, el.clientHeight, el.scrollHeight]);
    assert.equal(size[0], size[1]);
    assert.equal(size[2], size[3]);
    console.log("Tracking settings geometry", width, height, size);
  }
  await button("調整する").click();
  await button("不足分のみ調整").click();
  await button("調整を取り消す").click();
  await button("調整する").click();
  await button("頭の位置（左右）を調整").click();
  await dialog.getByLabel("プロファイル名").waitFor();
  await page.evaluate(() => {
    window.settings(true, "3d");
    window.publish({ threeDCalibration: { phase: "read-failed", generation: 9, profileId: "saved", canLookForward: false } });
  });
  await dialog.waitFor({ state: "detached" });
  await page.getByText(/既存の正面を保護/).waitFor();
  assert(await button("正面に合わせる").isDisabled());
  assert(await select.isEnabled());
  assert.equal(await button("調整する").count(), 0);
  await page.evaluate(() => window.publish({ threeDCalibration: { phase: "ready", generation: 10, profileId: "saved",
    tracking: "tracked", valid: true, canLookForward: true } }));
  await button("正面に合わせる").click();
  await page.waitForFunction(() => window.events.at(-1)[0] === "toast");
  assert.deepEqual(await page.evaluate(() => window.events.at(-2)), ["align", { kind: "3d", profileId: "saved", generation: 10 }]);
  const stance = toggle("立ち姿を連動");
  assert.equal(await stance.getAttribute("aria-checked"), "true");
  await stance.click();
  await page.waitForFunction(() => document.querySelector('[aria-label="立ち姿を連動"]').getAttribute("aria-checked") === "false");
  assert.deepEqual(await page.evaluate(() => window.events.at(-1)), ["update", { trackedStance: false }]);
  const hand = toggle("手の動きを反映");
  const preview = button("プレビューを表示");
  assert.equal(await hand.getAttribute("aria-checked"), "false");
  assert(await preview.isDisabled());
  await page.getByRole("combobox", { name: "カメラ" }).selectOption("mf-id");
  await hand.click();
  await page.getByText("追跡中", { exact: true }).waitFor();
  assert.equal(await page.locator(".hand-preview").count(), 0);
  assert.deepEqual(await page.evaluate(() => window.handEvents), [{ cameraId: "mf-id" }, { enabled: true }]);
  await preview.click();
  await dialog.getByAltText("カメラ映像").waitFor();
  assert.equal(await dialog.locator("svg line").count(), 2);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !window.frame && window.handEvents.at(-1) === false);
  await preview.click();
  await dialog.getByAltText("カメラ映像").waitFor();
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    delete document.hidden;
  });
  await dialog.waitFor({ state: "detached" });
  await preview.click();
  await dialog.getByAltText("カメラ映像").waitFor();
  await page.evaluate(() => window.settings(true, "2d"));
  await dialog.waitFor({ state: "detached" });
  assert.equal(await hand.count(), 0);
  assert.equal(await stance.count(), 0);
  await page.evaluate(() => window.settings(true, "3d"));
  await page.waitForFunction(() => document.querySelector("#hand-camera")?.value === "mf-id");
  assert.equal(await stance.getAttribute("aria-checked"), "false");
  assert.equal(await hand.getAttribute("aria-checked"), "true");
  assert.deepEqual(await page.evaluate(() => window.handEvents.slice(2)), [true, false, true, false, true, false]);
  for (const change of [{ connected: false }, { preferences: { enabled: true, cameraId: "other" } }]) {
    await preview.click();
    await dialog.getByAltText("カメラ映像").waitFor();
    await page.evaluate(async patch => {
      const hands = window.runtimePlayer.handTracking;
      const current = await hands.getStatus();
      hands.emit({ ...current, revision: current.revision + 1, ...patch });
    }, change);
    await dialog.waitFor({ state: "detached" });
    await page.waitForFunction(() => !window.frame && window.handEvents.at(-1) === false);
    await page.evaluate(async () => {
      const hands = window.runtimePlayer.handTracking;
      const current = await hands.getStatus();
      hands.emit({ ...current, revision: current.revision + 1, connected: true,
        preferences: { enabled: true, cameraId: "mf-id" } });
    });
    await page.waitForFunction(() => document.querySelector("#hand-camera")?.value === "mf-id");
    assert.equal(await dialog.count(), 0);
  }
  assert(await page.locator(".settings-scroll").evaluate(el => el.scrollWidth <= el.clientWidth));
  await hand.click();
  await page.waitForFunction(() => window.handEvents.at(-1).enabled === false);
  assert.equal(await page.evaluate(() => window.events.filter(([action]) => action === "stop").length), 1);
  await page.evaluate(() => window.settings(false));
  await select.waitFor({ state: "detached" });
  await page.evaluate(() => window.settings());
  await select.waitFor();
  assert.equal(await page.evaluate(() => window.events.filter(([action]) => action === "start").length), 2);
  console.log("Passed input settings, calibration, 3D transitions, camera selection, preview cleanup and hand-only stop.");
}
