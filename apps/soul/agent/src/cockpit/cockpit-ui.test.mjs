// @ts-check
import { settingsSource } from "./cockpit-settings-source.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// 操縦席 UI 改定 Domain B: preact コンポーネント層（src/cockpit/ui/）の機械テスト。
//  (1) Node インポートスモーク = 「トップレベル副作用ゼロ」の構造証明（document/EventSource の無い
//      Node で import が成功する・standalone vendor が bare import ゼロで Node からも読める事実の活用）。
//  (2) 構造テスト（s7 の独立性テスト流儀）: ui/*.mjs の import が ../vendor/・../view-logic/・./（ui 内）
//      に閉じている（魂の他部位・node:* を import しない = ブラウザコード純度）。
//  (3) rows.mjs の fixture: SSE イベント → 行レコードが現 cockpit.html の表示文字列と機能同値・
//      speaking 行の規律・**意図的非表示（view-logic が null）で行を作らない**の機械的遵守。
//  (4) hooks を使わないコンポーネント（TopBar/HealthLine/FeedRow）の vnode 走査スモーク（render 不要・
//      preact 公開形状 type/props のみに依存）。
// このファイルは src/cockpit/ 直下（配信サブツリー外）に置く: 静的配信ツリー（/ui/*.mjs）へ
// node:test を import するファイルを混ぜないため。

const COCKPIT_DIR = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.join(COCKPIT_DIR, "ui");

import { SSE_EVENT_NAMES, App, mount, initialHealth, settingsFromSnapshot, mergeStreamPrepSnapshot, mergeSettingsSnapshot, StartupNotices } from "./ui/app.mjs";
import { TopBar, HealthLine, HealthStat, identityDisplayName, cockpitDocumentTitle, NEUTRAL_COCKPIT_TITLE } from "./ui/header.mjs";
import { Feed, FeedRow, isStuckToBottom, STICK_THRESHOLD_PX } from "./ui/feed.mjs";
import { fireAudioDiagnostic } from "./view-logic/fire-audio-log.mjs";
import {
  emptyFeed,
  feedWithTranscript,
  feedWithGhost,
  feedWithFireMarker,
  feedWithVisionMarker,
  feedWithBargeInMarker,
  feedWithSelfFireMarker,
  feedWithSpeaking,
  feedFromHistory,
  feedAfterSseEvent
} from "./ui/rows.mjs";
import { COCKPIT_CSS, injectStyles } from "./ui/styles.mjs";
import { DrivePanel, FireButtons, SelfFirePill, VerbositySelect, BargeInPill, VERBOSITY_OPTIONS } from "./ui/control-bar.mjs";
import {
  SettingsDrawer,
  CockpitSettingsModal,
  SETTINGS_CATEGORIES,
  settingsModalNextCategory,
  settingsModalKeyboardCategoryAction,
  settingsModalGuardedNavigation,
  settingsModalEventRoute,
  settingsModalCloseAction,
  settingsModalFocusBoundary,
  settingsModalFocusableNodes,
  settingsModalFocusEntryTarget,
  settingsModalFocusReturnTarget,
  SettingsSelect,
  DrawerStatus
} from "./ui/settings-drawer.mjs";
import { ConversationInstructionEditor } from "./ui/conversation-instruction-editor.mjs";
import { soulStatusView, selfFireToggleView, killSwitchView, bargeInToggleView } from "./view-logic/control.mjs";
import { chatStatusView, channelStatusView } from "./view-logic/status.mjs";
import { BRAIN_LABELS } from "./view-logic/health.mjs";

// ── (1) Node インポートスモーク（import 文自体が成功している時点で副作用ゼロの構造証明）──

test("ui import スモーク: 全 ui/*.mjs が Node で import でき、主要 export が関数/文字列", () => {
  for (const fn of [App, mount, TopBar, HealthLine, HealthStat, Feed, FeedRow, injectStyles,
    emptyFeed, feedWithTranscript, feedWithGhost, feedWithFireMarker,
    feedWithVisionMarker, feedWithBargeInMarker, feedWithSelfFireMarker, feedWithSpeaking,
    feedFromHistory, feedAfterSseEvent, isStuckToBottom, settingsFromSnapshot, initialHealth]) {
    assert.equal(typeof fn, "function");
  }
  assert.equal(typeof COCKPIT_CSS, "string");
  assert.ok(COCKPIT_CSS.length > 0);
  // ここまで到達した = ui/*.mjs のトップレベルが document/EventSource/window に触れていない
  // （触れていれば Node では ReferenceError で import 自体が落ちる）。
});

// ── (2) 構造テスト: ui のブラウザコード純度（import の閉包・s7 独立性テスト流儀）──

test("ui 構造: ui/*.mjs の import は ../vendor/・../view-logic/・./（ui 内）に閉じる", () => {
  const files = readdirSync(UI_DIR).filter((f) => f.endsWith(".mjs"));
  assert.ok(files.length >= 5, "ui/ に .mjs が 5 つ以上ある（app/header/feed/rows/styles）");
  const importRe = /(?:^|\n)\s*import\s[^;]*?from\s+["']([^"']+)["']/g;
  for (const f of files) {
    const src = readFileSync(path.join(UI_DIR, f), "utf8");
    for (const m of src.matchAll(importRe)) {
      const spec = m[1];
      const allowed =
        spec === "../vendor/htm.preact.standalone.mjs" ||
        (spec.startsWith("../view-logic/") && spec.endsWith(".mjs")) ||
        (spec.startsWith("./") && spec.endsWith(".mjs") && !spec.includes("/../"));
      assert.ok(allowed, `${f} の import "${spec}" は許可先（vendor/view-logic/ui 内）ではない`);
      assert.ok(!spec.startsWith("node:"), `${f} が node:* を import している（ブラウザコード純度違反）`);
    }
  }
});

// ── (3) SSE 購読リスト ──

test("SSE_EVENT_NAMES: 購読するイベントの名前と順序を固定", () => {
  assert.deepEqual(SSE_EVENT_NAMES, [
    "state", "vad", "transcript", "discard", "diagnostic", "soul",
    "fire", "visionCaptured", "visualIntuition", "voiceIntuition", "longTermIntuition", "usage", "selfFire", "chatStatus", "chatDiagnostic",
    "fireAsk", "latency", "quota", "warnings"
  ]);
  assert.equal(SSE_EVENT_NAMES.length, 19);
});

// ── (4) rows fixture: 現 cockpit.html と機能同値の行レコード ──
// 時刻はローカル成分から epoch を作り TZ 非依存に検証（format-time.test.mjs の流儀）。

const T0 = new Date(2026, 6, 14, 14, 2, 11).getTime(); // ローカル 14:02:11
const T1 = new Date(2026, 6, 14, 14, 3, 40).getTime(); // ローカル 14:03:40

test("transcript: 話者ラベル・行クラス・latency が現 HTML 同値（addTranscriptRow :386-408）", () => {
  // live 行（latencyMs あり・appendedAtMs 時刻）。
  let feed = feedWithTranscript(emptyFeed(), {
    speaker: "viewer", displayName: "taro", text: "がんばれー", latencyMs: 1500, appendedAtMs: T0
  }, T1);
  assert.equal(feed.rows.length, 1);
  const row = feed.rows[0];
  assert.equal(row.kind, "transcript");
  assert.equal(row.timeText, "14:02:11"); // appendedAtMs 優先（:392）
  assert.equal(row.rowClass, "row speaker-viewer");
  assert.equal(row.whoText, "viewer(taro)");
  assert.equal(row.text, "がんばれー");
  assert.equal(row.latText, "(1.5s)");
  // speaker 欠落は you・latencyMs 無しは latText null（履歴行と同じ）。
  feed = feedWithTranscript(emptyFeed(), { text: "ボス強すぎ", appendedAtMs: T0 }, T1);
  assert.equal(feed.rows[0].rowClass, "row speaker-you");
  assert.equal(feed.rows[0].whoText, "you");
  assert.equal(feed.rows[0].latText, null);
  // appendedAtMs 欠落は nowMs へフォールバック。
  feed = feedWithTranscript(emptyFeed(), { text: "x" }, T1);
  assert.equal(feed.rows[0].timeText, "14:03:40");
});

test("transcript: brain 札（多頭化 Domain C・d.brain が additive に latText へ織り込まれる）", () => {
  // soul 行 + brain 札あり → "(Ns · brain)"。
  let feed = feedWithTranscript(emptyFeed(), {
    speaker: "soul", text: "はい", latencyMs: 2345, brain: "claude", appendedAtMs: T0
  }, T1);
  assert.equal(feed.rows[0].latText, "(2.3s · claude)");
  // brain 未搭載（you/viewer 行や brain 未注入時の soul 行）は従来どおり (Ns) のみ。
  feed = feedWithTranscript(emptyFeed(), { speaker: "soul", text: "はい", latencyMs: 2345, appendedAtMs: T0 }, T1);
  assert.equal(feed.rows[0].latText, "(2.3s)");
});

test("speaking 行の規律: transcript/ghost は除去してから積む・マーカー行は除去しない", () => {
  let feed = feedWithSpeaking(emptyFeed(), true);
  assert.deepEqual(feed.rows.map((r) => r.kind), ["speaking"]);
  // 二重 show は同一 feed（showSpeakingRow :375 `if (speakingRow) return;`）。
  assert.equal(feedWithSpeaking(feed, true), feed);
  // マーカー行（fire）は speaking を残したまま後ろに積む（原実装は removeSpeakingRow を呼ばない）。
  feed = feedWithFireMarker(feed, { includedCount: 3, injectedChars: 42 }, T0);
  assert.deepEqual(feed.rows.map((r) => r.kind), ["speaking", "fire-marker"]);
  const gameFeed = feedWithTranscript(feed, { speaker: "game", text: "名前\n台詞", appendedAtMs: T0 }, T0);
  assert.deepEqual(gameFeed.rows.map((r) => r.kind), ["speaking", "fire-marker", "transcript"]);
  assert.equal(gameFeed.rows.at(-1).whoText, "ゲーム画面");
  assert.equal(gameFeed.rows.at(-1).text, "名前\n台詞");
  // transcript は speaking を除去してから積む（:387）。
  feed = feedWithTranscript(feed, { text: "hello", appendedAtMs: T0 }, T0);
  assert.deepEqual(feed.rows.map((r) => r.kind), ["fire-marker", "transcript"]);
  // ghost も同様（:418）。
  feed = feedWithSpeaking(feed, true);
  feed = feedWithGhost(feed, "(discarded)", T0);
  assert.deepEqual(feed.rows.map((r) => r.kind), ["fire-marker", "transcript", "ghost"]);
  // hide: あれば除去・なければ同一 feed。
  const shown = feedWithSpeaking(feed, true);
  assert.deepEqual(feedWithSpeaking(shown, false).rows.map((r) => r.kind),
    ["fire-marker", "transcript", "ghost"]);
  assert.equal(feedWithSpeaking(feed, false), feed);
});

test("feedWithGhost: label null は行を作らない（意図的非表示の機械的遵守・同一 feed）", () => {
  const feed = feedWithSpeaking(emptyFeed(), true);
  // null → 同一 feed（speaking 行も除去しない = 何も起きない）。
  assert.equal(feedWithGhost(feed, null, T0), feed);
  // 実ラベルは ghost 行（時刻は nowMs・話者不明で text のみ）。
  const g = feedWithGhost(feed, "(asr failed)", T0);
  assert.deepEqual(g.rows.map((r) => r.kind), ["ghost"]);
  assert.equal(g.rows[0].timeText, "14:02:11");
  assert.equal(g.rows[0].text, "(asr failed)");
});

test("マーカー行: fire/vision/barge-in/self-fire の文字列が現 HTML 同値", () => {
  // fire: atMs 優先の時刻（:452）+ fireMarkerText。
  let feed = feedWithFireMarker(emptyFeed(), { includedCount: 3, injectedChars: 42, atMs: T0 }, T1);
  assert.equal(feed.rows[0].timeText, "14:02:11");
  assert.deepEqual(
    [feed.rows[0].whoText, feed.rows[0].markerText, feed.rows[0].text],
    ["fire", "*", "fired (3 lines, 42 chars injected)"]
  );
  // vision: サムネ data URI（非保存・<img> にだけ渡す）。
  feed = feedWithVisionMarker(emptyFeed(), {
    title: "FooGame", width: 1920, height: 1080, elapsedMs: 123, jpegBase64: "abc123"
  }, T0);
  assert.equal(feed.rows[0].text, 'saw "FooGame" (1920x1080, 123ms)');
  assert.equal(feed.rows[0].thumbSrc, "data:image/jpeg;base64,abc123");
  // jpegBase64 欠落はサムネ無し（:498 `if (d.jpegBase64)`）。
  feed = feedWithVisionMarker(emptyFeed(), { title: "F", width: 1, height: 1, elapsedMs: 1 }, T0);
  assert.equal(feed.rows[0].thumbSrc, null);
  // barge-in。
  feed = feedWithBargeInMarker(emptyFeed(), { charsSpoken: 3, totalChars: 10, elapsedMs: 250 }, T0);
  assert.deepEqual(
    [feed.rows[0].whoText, feed.rows[0].markerText, feed.rows[0].text],
    ["barge-in", "!!", "interrupted (3/10 chars spoken, 250ms)"]
  );
  // self-fire。
  feed = feedWithSelfFireMarker(emptyFeed(), { kind: "silence" }, T0);
  assert.deepEqual([feed.rows[0].whoText, feed.rows[0].markerText, feed.rows[0].text],
    ["self", "~", "self-fire (silence)"]);
});

test("feedFromHistory: 全置換・履歴行に latency 無し（renderHistory :410-413）", () => {
  const feed = feedFromHistory(
    [
      { speaker: "you", text: "a", appendedAtMs: T0 },
      { speaker: "soul", text: "b", appendedAtMs: T1 },
      { speaker: "viewer", displayName: "taro", text: "c", appendedAtMs: T1 }
    ],
    T1
  );
  assert.deepEqual(feed.rows.map((r) => [r.kind, r.whoText, r.latText]), [
    ["transcript", "you", null],
    ["transcript", "soul", null],
    ["transcript", "viewer(taro)", null]
  ]);
  // 空履歴は空フィード（timeline.innerHTML = "" と同値）。
  assert.deepEqual(feedFromHistory([], T0).rows, []);
  assert.deepEqual(feedFromHistory(undefined, T0).rows, []);
});

// ── (5) feedAfterSseEvent: SSE → タイムラインの単一経路（subscribe :814-897 の分岐移植）──

test("feedAfterSseEvent: vad は speechStart で出現・speechEnd/speechCancel で消滅・未知 type は無変化", () => {
  let feed = feedAfterSseEvent(emptyFeed(), "vad", { type: "speechStart" }, T0);
  assert.deepEqual(feed.rows.map((r) => r.kind), ["speaking"]);
  assert.deepEqual(feedAfterSseEvent(feed, "vad", { type: "speechEnd" }, T0).rows, []);
  assert.deepEqual(feedAfterSseEvent(feed, "vad", { type: "speechCancel" }, T0).rows, []);
  assert.equal(feedAfterSseEvent(feed, "vad", { type: "somethingElse" }, T0), feed);
});

// ── ディスパッチ経路の固定（W4 回帰保護の穴埋め・Orch/test レーン指摘）──
// 行構築関数だけでなく SSE からの振り分けを経て種類・表示を確認する。

test("feedAfterSseEvent: transcript は転写行へディスパッチ（case→feedWithTranscript の対応を固定）", () => {
  const feed = feedAfterSseEvent(emptyFeed(), "transcript", {
    speaker: "viewer", displayName: "taro", text: "がんばれー", latencyMs: 1500, appendedAtMs: T0
  }, T1);
  assert.equal(feed.rows.length, 1);
  const row = feed.rows[0];
  assert.equal(row.kind, "transcript"); //                改名なら default 落ち（rows 空）・取り違えなら別 kind で RED
  assert.equal(row.rowClass, "row speaker-viewer"); //    speakerRowClass 由来
  assert.equal(row.whoText, "viewer(taro)"); //           speakerLabel 由来
  assert.equal(row.text, "がんばれー");
  assert.equal(row.latText, "(1.5s)"); //                 latencyLabel 由来（live 行のみ）
  assert.equal(row.timeText, "14:02:11"); //              appendedAtMs 優先
});

test("feedAfterSseEvent: visionCaptured は視覚マーカー行へディスパッチ（case→feedWithVisionMarker の対応を固定）", () => {
  const feed = feedAfterSseEvent(emptyFeed(), "visionCaptured", {
    title: "FooGame", width: 1920, height: 1080, elapsedMs: 123, jpegBase64: "abc123"
  }, T0);
  assert.equal(feed.rows.length, 1);
  const row = feed.rows[0];
  assert.equal(row.kind, "vision-marker"); //             取り違えなら別 kind で RED
  assert.equal(row.text, 'saw "FooGame" (1920x1080, 123ms)'); // visionMarkerText 由来
  assert.equal(row.thumbSrc, "data:image/jpeg;base64,abc123"); // 非保存の data URI（他の行構築関数には無い）
});

test("feedAfterSseEvent: diagnostic は bargeIn を先に専用マーカー行へ分流（L0 裁定・:842）", () => {
  const feed = feedAfterSseEvent(
    emptyFeed(), "diagnostic",
    { type: "bargeIn", charsSpoken: 3, totalChars: 10, elapsedMs: 250 }, T0
  );
  assert.equal(feed.rows[0].kind, "barge-in-marker");
  assert.equal(feed.rows[0].text, "interrupted (3/10 chars spoken, 250ms)");
});

test("feedAfterSseEvent: diagnostic の表示型はゴースト行・意図的非表示型は行を作らない", () => {
  // 表示型（例: asrFailure / fireVisionError の kind+message 形）。
  let feed = feedAfterSseEvent(emptyFeed(), "diagnostic", { type: "asrFailure" }, T0);
  assert.deepEqual([feed.rows[0].kind, feed.rows[0].text], ["ghost", "(asr failed)"]);
  feed = feedAfterSseEvent(emptyFeed(), "diagnostic",
    { type: "fireVisionError", kind: "no-target", message: "not configured" }, T0);
  assert.equal(feed.rows[0].text, "(vision fire: no-target — not configured)");
  const base = emptyFeed();
  assert.equal(feedAfterSseEvent(base, "diagnostic", { type: "futureUnknown" }, T0), base);
});

test("feedAfterSseEvent: fire は accepted:true のみマーカー行（false はタイムライン無変化）", () => {
  const feed = feedAfterSseEvent(emptyFeed(), "fire",
    { accepted: true, includedCount: 2, injectedChars: 10, atMs: T0 }, T1);
  assert.equal(feed.rows[0].kind, "fire-marker");
  const base = emptyFeed();
  assert.equal(feedAfterSseEvent(base, "fire", { accepted: false, reason: "busy" }, T0), base);
});

test("ログは音声の送信結果と送信後の失敗を該当する発話の行に表示する", () => {
  let feed = feedAfterSseEvent(emptyFeed(), "fire", { accepted: true, fireId: 10 }, T0);
  feed = feedAfterSseEvent(feed, "fire", { accepted: true, fireId: 11 }, T0);
  feed = feedAfterSseEvent(feed, "diagnostic", {
    type: "fireAudioInput", fireId: 11, status: "unsupported-model"
  }, T0);
  feed = feedAfterSseEvent(feed, "diagnostic", {
    type: "fireAudioInput", fireId: 10, status: "sent", seconds: 1.24, speakerCount: 2, retentionLimited: true
  }, T0);
  feed = feedAfterSseEvent(feed, "diagnostic", {
    type: "fireAudioOutcome", fireId: 10, status: "inference-failed"
  }, T0);
  assert.equal(feed.rows.length, 2);
  assert.match(feed.rows[0].text, /音声を送信（合計1\.2秒、2人、保持上限で一部省略） · 送信後に推論が失敗$/);
  assert.match(feed.rows[1].text, /音声未送信（モデルが音声入力に未対応）$/);
  feed = feedAfterSseEvent(feed, "diagnostic", {
    type: "fireAudioInput", fireId: 12, status: "unreported"
  }, T0);
  assert.equal(feed.rows[2].text, "発話 #12 — 音声の送信未確認（送信状況の通知がなかった）");
  assert.equal(feedAfterSseEvent(feed, "diagnostic", {
    type: "fireAudioInput", fireId: 12, status: "unknown"
  }, T0), feed);
});

test("feedAfterSseEvent: selfFire は fired:true でマーカー行・fired:false でゴースト行", () => {
  let feed = feedAfterSseEvent(emptyFeed(), "selfFire", { kind: "comment-call", fired: true }, T0);
  assert.deepEqual([feed.rows[0].kind, feed.rows[0].text], ["self-fire-marker", "self-fire (comment-call)"]);
  feed = feedAfterSseEvent(emptyFeed(), "selfFire", { kind: "silence", fired: false, reason: "busy" }, T0);
  assert.deepEqual([feed.rows[0].kind, feed.rows[0].text], ["ghost", "(self-fire: silence not fired — busy)"]);
});

test("同じ発話の人と窓の音を個別に表示し、窓の取得失敗を区別する", () => {
  const fireId = 21;
  const event = "llm.audio.input";
  const feed = feedAfterSseEvent(emptyFeed(), "fire", { accepted: true, fireId }, T0);
  const people = fireAudioDiagnostic({ event, fireId, source: "people", status: "sent", seconds: 1.24, speakerCount: 2 });
  const window = fireAudioDiagnostic({ event, fireId, source: "window", status: "sent", seconds: 4.56, retentionLimited: true });
  assert.deepEqual(window, {
    type: "fireAudioInput", fireId, source: "window", status: "sent", seconds: 4.56, retentionLimited: true
  });
  const withPeople = feedAfterSseEvent(feed, "diagnostic", people, T0);
  const withBoth = feedAfterSseEvent(withPeople, "diagnostic", window, T0);
  assert.equal(withBoth.rows.length, 1);
  assert.match(withBoth.rows[0].text, /音声を送信（合計1\.2秒、2人） · 窓の音を送信（合計4\.6秒、保持上限で一部省略）$/);
  const outcome = fireAudioDiagnostic({ event: "llm.audio.outcome", fireId, source: "window", status: "invalidated" });
  assert.match(feedAfterSseEvent(withBoth, "diagnostic", outcome, T0).rows[0].text, /窓の音：送信後に受音履歴が無効になった$/);
  const missing = fireAudioDiagnostic({ event, fireId, source: "window", status: "target-missing" });
  assert.match(feedAfterSseEvent(withPeople, "diagnostic", missing, T0).rows[0].text, /窓の音未送信（対象の窓が見つからなかった）$/);
  const failed = fireAudioDiagnostic({ event, fireId, source: "window", status: "capture-failed" });
  assert.match(feedAfterSseEvent(withPeople, "diagnostic", failed, T0).rows[0].text, /窓の音未送信（対象の窓の音を取得できなかった）$/);
  assert.equal(fireAudioDiagnostic({ event, fireId, source: "people", status: "capture-failed" }), null);
});

test("feedAfterSseEvent: discard/chatDiagnostic はゴースト行・観測補助 kind は行を作らない", () => {
  let feed = feedAfterSseEvent(emptyFeed(), "discard", { discarded: 4 }, T0);
  assert.deepEqual([feed.rows[0].kind, feed.rows[0].text], ["ghost", "(discarded)"]);
  feed = feedAfterSseEvent(emptyFeed(), "chatDiagnostic", { kind: "notLive", message: "not started" }, T0);
  assert.equal(feed.rows[0].text, "(chat: notLive — not started)");
  const base = emptyFeed();
  for (const kind of ["connected", "stopped", "ignoredRenderers", "listenerError"]) {
    assert.equal(feedAfterSseEvent(base, "chatDiagnostic", { kind }, T0), base, `${kind} は非表示`);
  }
});

test("feedAfterSseEvent: state/soul/usage/chatStatus はタイムライン行を作らない", () => {
  const base = feedWithTranscript(emptyFeed(), { text: "x", appendedAtMs: T0 }, T0);
  assert.equal(feedAfterSseEvent(base, "state", { ears: "listening" }, T0), base);
  assert.equal(feedAfterSseEvent(base, "soul", { state: "thinking" }, T0), base);
  assert.equal(feedAfterSseEvent(base, "usage", { usage: { input_tokens: 1 } }, T0), base);
  assert.equal(feedAfterSseEvent(base, "chatStatus", { status: "live" }, T0), base);
});

test("行 id: 単調増加で一意（preact の key・履歴復元後も衝突しない）", () => {
  let feed = feedFromHistory([{ text: "a" }, { text: "b" }], T0);
  feed = feedWithGhost(feed, "(discarded)", T0);
  feed = feedWithFireMarker(feed, {}, T0);
  const ids = feed.rows.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ids, [...ids].sort((a, b) => a - b));
});

// ── (6) 自動スクロールの判定純関数（モック §2: 末尾追従・上へスクロールで停止）──

test("isStuckToBottom: 末尾近傍のみ true（閾値 STICK_THRESHOLD_PX）", () => {
  assert.equal(isStuckToBottom({ scrollTop: 960, scrollHeight: 1200, clientHeight: 240 }), true); // ぴったり末尾
  assert.equal(
    isStuckToBottom({ scrollTop: 960 - STICK_THRESHOLD_PX + 1, scrollHeight: 1200, clientHeight: 240 }),
    true
  ); // 閾値内
  assert.equal(
    isStuckToBottom({ scrollTop: 960 - STICK_THRESHOLD_PX, scrollHeight: 1200, clientHeight: 240 }),
    false
  ); // 閾値ちょうどは追従しない
  assert.equal(isStuckToBottom({ scrollTop: 0, scrollHeight: 1200, clientHeight: 240 }), false); // 上端
});

// ── (7) app の純関数（snapshot → Domain C 向け設定現況・health 初期値）──

test("settingsFromSnapshot: 設定系現況の取り出し（欠落は null・applyState :279-283 の入力）", () => {
  assert.deepEqual(settingsFromSnapshot(null), {
    channel: null, visionTarget: null, windowCapture: null, windowCaptureRevision: null, visionHistory: null,
    visualIntuition: null, visualIntuitionRevision: null, selfFire: null, verbosity: null, audioDevice: null, chat: null,
    voiceIntuition: null, voiceIntuitionStatus: null, voiceIntuitionRevision: null,
    screenGaze: null, screenGazeRevision: null,
    longTermIntuition: null, longTermIntuitionStatus: null, longTermIntuitionRevision: null,
    bargeIn: null, // 「朗読と合いの手」: gate 未生成なら null（selfFire と同型）。
    speakStart: null, // speak-now 合意 §5: scheduler 未生成なら null（verbosity と同型）。
    commentBusy: null, // コメント反応の合意 §2: scheduler 未生成なら null（speakStart と同型）。
    killed: false, // S8: サーバ既定 false（他の null 許容フィールドとは非対称）。
    brain: null, // 多頭化 Domain C: audioDevice/channel と同型の null 許容。
    role: null, // 配信の組み直し Domain A: brain と同型の null 許容（roleStatus 未注入なら null）。
    notices: [], // 配信の組み直し Domain A: 起動時の知らせ（無ければ空）。
    memory: null, // 配信間記憶: brain と同型の null 許容（memoryStatus 未注入なら null）。
    compaction: null, // 圧縮の目安: memory と同型の null 許容（contextCompactionStatus 未注入なら null）。
    streamPrep: null,
    streamPrepRevision: null,
    directAudioSupported: null,
    codexFast: null, // ①の Codex の頭の fast: compaction と同型の null 許容（codexFastStatus 未注入なら null）。
    stream: null // 配信の組み直し Domain D: 場の状態（無い古いサーバは null）。
  });
  const s = {
    channel: { configured: true, url: "ws://x — redacted" },
    visionTarget: { title: "FooGame" },
    windowCapture: { stream: { state: "capturing" }, discord: { state: "notFound" } },
    windowCaptureRevision: 42,
    visionHistory: { frameCount: 3, intervalMs: 500 },
    visualIntuition: { stream: false, discord: true }, visualIntuitionRevision: 7,
    voiceIntuition: { stream: "high", discord: "standard" }, voiceIntuitionRevision: 6,
    voiceIntuitionStatus: { state: "learning", connected: true },
    screenGaze: { stream: true, discord: false }, screenGazeRevision: 9,
    longTermIntuition: { stream: { enabled: true, threshold: 0.925 }, discord: { enabled: false, threshold: 0.9 } },
    longTermIntuitionStatus: { stream: { state: "ready" }, discord: { state: "stopped" } }, longTermIntuitionRevision: 8,
    selfFire: { enabled: true },
    verbosity: "chatty",
    speakStart: "speak-now",
    commentBusy: "hold",
    audioDevice: { name: "MV7+" },
    chat: { source: "abc", connected: true, state: "live" },
    bargeIn: { enabled: false },
    killed: true,
    brain: { brain: "codex", credentialHealth: true },
    role: { id: "chappy", displayName: "チャッピー", brain: "codex", body: true, roles: [{ id: "chappy", displayName: "チャッピー" }] },
    notices: ["今の設定をロールへ引っ越した（古い設定のキーは残してある）。"],
    memory: { lastRecordAtMs: 1721234567890, recording: false },
    compaction: { thresholdTokens: 200_000 },
    streamPrep: { sttEngine: "haas", ocrEnabled: false },
    streamPrepRevision: 2,
    directAudioSupported: true,
    codexFast: { enabled: true, applicable: true, supported: true },
    stream: { phase: "open", error: null, openedAtMs: 1721234560000 }
  };
  assert.deepEqual(settingsFromSnapshot(s), s);
});

test("遅れた POST が SSE の両撮影状態と配信タイトルを巻き戻さない。旧版同士では到着順", () => {
  const older = settingsFromSnapshot({
    visionTarget: { title: "A" }, windowCaptureRevision: 1,
    windowCapture: { stream: { state: "waiting" }, discord: { state: "capturing" } },
    streamPrep: { ocrEnabled: true }, streamPrepRevision: 5
  });
  const latest = settingsFromSnapshot({
    visionTarget: { title: "B  " }, windowCaptureRevision: 2,
    windowCapture: { stream: { state: "capturing" }, discord: { state: "unset" } }
  });
  const expected = { ...latest, streamPrep: older.streamPrep, streamPrepRevision: 5 };
  assert.deepEqual(mergeSettingsSnapshot(latest, older), expected);
  assert.deepEqual(mergeSettingsSnapshot(older, latest), expected);
  const legacy = settingsFromSnapshot({ visionTarget: { title: "旧版" } });
  assert.deepEqual(mergeSettingsSnapshot(latest, legacy), latest);
  assert.deepEqual(mergeSettingsSnapshot(settingsFromSnapshot(null), legacy), legacy);
});

test("遅れた STT 保存応答は SSE 後の設定や場を巻き戻さない", async () => {
  const sttResponse = Promise.resolve({
    streamPrep: { sttEngine: "haas", ocrEnabled: true },
    streamPrepRevision: 2,
    stream: { phase: "closed" }
  });
  const latest = settingsFromSnapshot({
    streamPrep: { sttEngine: "haas", ocrEnabled: false },
    streamPrepRevision: 3,
    stream: { phase: "open" }
  });
  assert.equal(mergeStreamPrepSnapshot(latest, await sttResponse), latest);
  const newPreference = mergeStreamPrepSnapshot(latest, {
    streamPrep: { sttEngine: "haas", ocrEnabled: true },
    streamPrepRevision: 4,
    stream: { phase: "closed" }
  });
  assert.equal(newPreference.streamPrep.ocrEnabled, true);
  assert.equal(newPreference.stream.phase, "open");
});

test("Settings modal「ロール」（頭の調整・配信の組み直し Domain E で頭脳・会話から移した）: 圧縮の上に「返事の速さ」の Codex の fast トグルを置き、POST /api/codex-fast → snapshot 反映", () => {
  const source = settingsSource();
  const brainPanel = source.slice(
    source.indexOf('id="cockpit-settings-panel-role"'),
    source.indexOf('id="cockpit-settings-panel-drive"')
  );
  const listSide = brainPanel.slice(brainPanel.indexOf("` : html`"));
  // 置き場所: ロールのタブの一覧側（性格の指示の編集ページではない側）・圧縮の区画の前。
  assert.ok(listSide.indexOf('<h3 class="drawer-subhead">会話の圧縮</h3>') > listSide.indexOf('<h3 class="drawer-subhead">返事の速さ</h3>'));
  assert.match(listSide, /<label class="codex-fast-pill">\s*<span class="pill-label">Codex の fast<\/span>/);
  assert.match(
    listSide,
    /type="checkbox"\s*class="codex-fast-toggle"\s*disabled=\$\{codexFastView\.disabled\}\s*checked=\$\{codexFastView\.checked\}\s*onChange=\$\{onCodexFastToggle\}/
  );
  assert.match(listSide, /codexFastStatusLabel\(settings && settings\.codexFast\)/, "Claude の頭・非対応モデルが分かる表示");
  assert.match(listSide, /\$\{CODEX_FAST_NOTE\}/);
  assert.match(source, /report\("codexFast", res\.status\)/);
  // 配線: チェックの値（boolean）で POST し、view-logic の文言で失敗を出し、成功は snapshot を適用する。
  assert.match(
    source,
    /doFetch\("\/api\/codex-fast", \{[\s\S]*?body: JSON\.stringify\(\{ enabled \}\)[\s\S]*?codexFastPostErrorText\(res\)[\s\S]*?applySnapshot\(res\.j\)[\s\S]*?report\("codexFast"\)/
  );
  assert.match(source, /const enabled = !!\(ev && ev\.target && ev\.target\.checked\);/);
  assert.match(source, /const codexFastView = codexFastToggleView\(settings && settings\.codexFast\);/);
  assert.match(COCKPIT_CSS, /\.codex-fast-status\.on \{ color: var\(--up\); \}/);
});

test("Settings modal「ロール」（頭の調整・配信の組み直し Domain E で頭脳・会話から移した）: 圧縮を始める大きさの select + Set を置き、POST /api/compact-threshold → snapshot 反映", () => {
  const source = settingsSource();
  const brainPanel = source.slice(
    source.indexOf('id="cockpit-settings-panel-role"'),
    source.indexOf('id="cockpit-settings-panel-drive"')
  );
  assert.ok(brainPanel.length > 0);
  // 置き場所: ロールのタブ（性格の指示の編集ページではない側）。
  const listSide = brainPanel.slice(brainPanel.indexOf("` : html`"));
  assert.match(listSide, /<h3 class="drawer-subhead">会話の圧縮<\/h3>/);
  assert.match(listSide, /<label for="compact-threshold-select">圧縮を始める大きさ<\/label>/);
  assert.match(listSide, /id="compact-threshold-select"[\s\S]*?options=\$\{compactThresholdOptions\(Number\(compactSelected\)\)\}/);
  assert.match(listSide, /class="btn-compact-threshold-set"[^>]*onClick=\$\{onCompactThresholdSet\}/);
  assert.match(listSide, /compactThresholdStatusLabel\(settings && settings\.compaction\)/, "既定であることが分かる表示");
  assert.match(listSide, /\$\{COMPACT_THRESHOLD_NOTE\}/, "Codex の頭のときだけ効く旨");
  assert.match(source, /report\("compactThreshold", res\.status\)/);
  // 配線: トークン数（数）で POST し、view-logic の文言で失敗を出し、成功は snapshot を適用する。
  assert.match(
    source,
    /doFetch\("\/api\/compact-threshold", \{[\s\S]*?body: JSON\.stringify\(\{ tokens \}\)[\s\S]*?compactThresholdPostErrorText\(res\)[\s\S]*?applySnapshot\(res\.j\)[\s\S]*?report\("compactThreshold"\)/
  );
  assert.match(source, /const tokens = Number\(compactSelected\);/);
  // 現況同期: snapshot.compaction.thresholdTokens が変わったら select へ。
  assert.match(source, /compactThresholdSelection\(settings && settings\.compaction\)[\s\S]*?if \(compactCurrent != null\) setCompactSelected\(compactCurrent\)/);
  assert.match(COCKPIT_CSS, /\.drawer-section h3\.drawer-subhead \{ margin-top: 14px; \}/);
});

test("initialHealth: 初期表示 unknown（現 cockpit.html :158-159 の初期値と同値）", () => {
  assert.deepEqual(initialHealth(), {
    whisper: { status: "unknown", reason: null },
    ffmpeg: { status: "unknown", reason: null }
  });
});

test("cockpit.html: 静的初期 title は中立 Soul Cockpit（state 前に Cody/GPT を主張しない）", () => {
  const html = readFileSync(path.join(COCKPIT_DIR, "cockpit.html"), "utf8");
  assert.match(html, /<title>Soul Cockpit<\/title>/);
  assert.doesNotMatch(html, /こーでぃー|チャッピー|Claude|GPT/);
});

// ── (8) hooks 非使用コンポーネントの vnode 走査スモーク（render 不要・公開形状 type/props のみ）──

/** vnode ツリーからテキストを集める（関数コンポーネントは hooks 非使用前提で展開）。 */
function collectText(node, out = []) {
  if (node == null || node === false || node === true) return out;
  if (typeof node === "string" || typeof node === "number") {
    out.push(String(node));
    return out;
  }
  if (Array.isArray(node)) {
    for (const c of node) collectText(c, out);
    return out;
  }
  if (typeof node.type === "function") return collectText(node.type(node.props), out);
  return collectText(node.props && node.props.children, out);
}

test("FeedRow vnode スモーク: 各行種が view-logic 導出済み文字列を描く", () => {
  const texts = (row) => collectText(FeedRow({ row })).join("");
  assert.equal(texts({ kind: "speaking" }), "you······(speaking)");
  assert.equal(
    texts({ kind: "transcript", timeText: "14:02:11", rowClass: "row speaker-you", whoText: "you", text: "hi", latText: "(1.5s)" }),
    "14:02:11youhi(1.5s)"
  );
  // latText null は (Ns) を描かない（履歴行）。
  assert.equal(
    texts({ kind: "transcript", timeText: "14:02:11", rowClass: "row speaker-you", whoText: "you", text: "hi", latText: null }),
    "14:02:11youhi"
  );
  assert.equal(texts({ kind: "ghost", timeText: "14:02:11", text: "(discarded)" }), "14:02:11(discarded)");
  assert.equal(
    texts({ kind: "fire-marker", timeText: "14:02:14", whoText: "fire", markerText: "*", text: "fired (3 lines, 42 chars injected)" }),
    "14:02:14fire*fired (3 lines, 42 chars injected)"
  );
  // vision: サムネ img は thumbSrc があるときだけ（テキストには出ない）。
  const visionRow = { kind: "vision-marker", timeText: "14:03:40", whoText: "vision", markerText: "*", text: 'saw "F" (1x1, 1ms)', thumbSrc: "data:image/jpeg;base64,x" };
  assert.equal(texts(visionRow), '14:03:40vision*saw "F" (1x1, 1ms)');
  assert.equal(texts({ kind: "unknown-kind" }), ""); // 未知 kind は何も描かない。
});

test("TopBar identity: サーバー提供のロールの名前（cody / chappy 以外も）を描き、形の違う・欠落は中立表示（配信の組み直し Domain A）", () => {
  const props = { ears: "listening", soul: "idle", warnings: [], quota: null, nowMs: 0 };
  assert.equal(identityDisplayName({ id: "cody", displayName: "こーでぃー" }), "こーでぃー");
  assert.equal(identityDisplayName({ id: "chappy", displayName: "チャッピー" }), "チャッピー");
  // 名前はロールが持つので、cody / chappy の 2 組に限らない（形だけを確かめる）。
  assert.equal(identityDisplayName({ id: "mio", displayName: "みお" }), "みお");
  assert.equal(identityDisplayName({ id: "role-2", displayName: " 二人目 " }), "二人目");
  assert.equal(identityDisplayName(null), NEUTRAL_COCKPIT_TITLE);
  assert.equal(identityDisplayName({ id: "Chappy", displayName: "チャッピー" }), NEUTRAL_COCKPIT_TITLE);
  assert.equal(identityDisplayName({ id: "../x", displayName: "x" }), NEUTRAL_COCKPIT_TITLE);
  assert.equal(identityDisplayName({ id: "mio", displayName: "  " }), NEUTRAL_COCKPIT_TITLE);
  assert.equal(identityDisplayName({ id: "mio", displayName: "あ".repeat(33) }), NEUTRAL_COCKPIT_TITLE);
  assert.equal(identityDisplayName({ id: 1, displayName: "こーでぃー" }), NEUTRAL_COCKPIT_TITLE);
  assert.equal(identityDisplayName({ id: "cody", displayName: 1 }), NEUTRAL_COCKPIT_TITLE);
  assert.equal(collectText(TopBar({ ...props, identity: { id: "cody", displayName: "こーでぃー" } })).join("").includes("こーでぃー"), true);
  assert.equal(collectText(TopBar({ ...props, identity: { id: "mio", displayName: "みお" } })).join("").includes("みお"), true);
  assert.equal(collectText(TopBar({ ...props, identity: undefined })).join("").includes(NEUTRAL_COCKPIT_TITLE), true);
  assert.equal(cockpitDocumentTitle({ id: "cody", displayName: "こーでぃー" }), "こーでぃー — Soul Cockpit");
  assert.equal(cockpitDocumentTitle({ id: "mio", displayName: "みお" }), "みお — Soul Cockpit");
  assert.equal(cockpitDocumentTitle({ id: "Bad", displayName: "GPT" }), NEUTRAL_COCKPIT_TITLE);
  assert.equal(cockpitDocumentTitle(null), NEUTRAL_COCKPIT_TITLE);
});

test("StartupNotices vnode: 起動時の知らせ（ロールへの引っ越しの結果）をログのタブの上に行で出す・無ければ何も描かない", () => {
  const vnode = StartupNotices({ notices: ["今の設定をロールへ引っ越した（古い設定のキーは残してある）。", "設定ファイルの写し: C:/x"] });
  assert.deepEqual(collectText(vnode), ["今の設定をロールへ引っ越した（古い設定のキーは残してある）。", "設定ファイルの写し: C:/x"]);
  assert.equal(StartupNotices({ notices: [] }), null);
  assert.equal(StartupNotices({}), null);
  const appSource = readFileSync(path.join(UI_DIR, "app.mjs"), "utf8");
  assert.match(appSource, /<\$\{StartupNotices\} notices=\$\{settings\.notices\} \/>/);
});

test("HealthLine vnode スモーク（ログのタブ）: ランプ・死活・声の出力先が乗る", () => {
  const vnode = HealthLine({
    ears: "listening",
    health: { whisper: { status: "up", reason: null }, ffmpeg: { status: "down", reason: "gone" } },
    audioDevice: { name: "MV7+" }
  });
  const text = collectText(vnode).join("");
  assert.ok(text.includes("Listening"), "ears 状態文言");
  assert.ok(text.includes("whisper"), "whisper 死活ラベル");
  assert.ok(text.includes("down — gone"), "down は reason 併記（healthStatusView 経由）");
  assert.ok(text.includes("MV7+"), "声の出力先（voiceOutputLabel 経由）");
});

// ── (9) styles: CSS 文字列の骨子（§7 の配色トークンが存在する・注入は冪等関数）──

test("COCKPIT_CSS: §7 承認配色トークンを含む（you 青・viewer 紫・barge-in 赤・teal・角丸 14px）", () => {
  assert.ok(COCKPIT_CSS.includes("--speaker-you: #7fb3ff"));
  assert.ok(COCKPIT_CSS.includes("--speaker-viewer: #c99be8"));
  assert.ok(COCKPIT_CSS.includes("--marker-barge: #e0928f"));
  assert.ok(COCKPIT_CSS.includes("--teal: #56d4b0"));
  assert.ok(COCKPIT_CSS.includes("--radius: 14px"));
  // ゴースト行 = グレー斜体（§7）。
  assert.match(COCKPIT_CSS, /\.row\.ghost \.text[^}]*font-style: italic/);
});

test("injectStyles: doc なしは何もしない（Node から安全に呼べる・実 DOM 注入は人間ゲート）", () => {
  assert.doesNotThrow(() => injectStyles(null));
  assert.doesNotThrow(() => injectStyles(undefined));
});

// ── (10) Domain C: 運転タブ + 設定引き出し（import スモーク / hooks 非使用部品の vnode 走査 / CSS）──
// DrivePanel / SettingsDrawer 本体は hooks（ローカル busy・入力欄 state）を使うため collectText の
// 「関数コンポーネント展開」流儀では走査できない（domain-b レビュー §6 申し送り 8）。
// → 表示導出は view-logic fixture（control.test.mjs / settings.test.mjs）で固定し、hooks 非使用の
//   葉部品（FireButtons/SelfFirePill/SettingsSelect/DrawerStatus）と上の帯の KILL（TopBar）を vnode 走査で固定する。

/** vnode ツリーから要素 vnode を集める（関数コンポーネントは hooks 非使用前提で展開）。 */
function collectElements(node, out = []) {
  if (node == null || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const c of node) collectElements(c, out);
    return out;
  }
  if (typeof node.type === "function") return collectElements(node.type(node.props), out);
  if (node.type) out.push(node);
  return collectElements(node.props && node.props.children, out);
}

test("準備・設定のフォーカス候補は折りたたみの要約を残し、非表示・無効・巡回対象外の操作を除く", () => {
  const details = {
    tagName: "DETAILS", open: false,
    querySelector: () => ({ contains: (/** @type {any} */ node) => node === summary })
  };
  const summary = { parentElement: details, tabIndex: 0 };
  const input = { parentElement: details, tabIndex: 0 };
  const nodes = [summary, input, { tabIndex: -1 }, { disabled: true }, { getClientRects: () => [] }];
  assert.deepEqual(settingsModalFocusableNodes(nodes), [summary]);
  details.open = true;
  assert.deepEqual(settingsModalFocusableNodes(nodes), [summary, input]);
});

test("Domain C import スモーク: control-bar/settings-drawer が Node で import でき、主要 export が揃う", () => {
  for (const fn of [DrivePanel, FireButtons, SelfFirePill, VerbositySelect, BargeInPill, SettingsDrawer, CockpitSettingsModal, SettingsSelect, DrawerStatus]) {
    assert.equal(typeof fn, "function");
  }
  // 口数モードの選択肢（値は固定の 3 択・wave 計画「口数配線」§2 裁定 A で実配線済み）。
  assert.deepEqual(VERBOSITY_OPTIONS, [
    { value: "quiet", label: "控えめ" },
    { value: "normal", label: "ふつう" },
    { value: "chatty", label: "おしゃべり" }
  ]);
});

test("Cockpit Settings modal shell: one labelled dialog, six internal tabs (配信の準備 / Discord の準備 / ロール / 運転 / 記憶 / ログ・配信の組み直し Domain E + Discord モード Domain G), and bounded prompt slot", () => {
  assert.deepEqual(SETTINGS_CATEGORIES.map((c) => c.id), ["prepare", "discord", "role", "drive", "memory", "log"]);
  assert.deepEqual(SETTINGS_CATEGORIES.map((c) => c.label), ["配信の準備", "Discord の準備", "ロール", "運転", "記憶", "ログ"]);
  const source = settingsSource();
  assert.match(source, /role="dialog"\s+aria-modal="true"/);
  assert.match(source, /role="tablist"/);
  assert.match(source, /role="tab"/);
  assert.equal((source.match(/role="tabpanel"/g) || []).length, 6, "one panel per category");
  for (const category of SETTINGS_CATEGORIES) {
    assert.match(source, new RegExp(`id="cockpit-settings-panel-${category.id}"[^>]*hidden=\\$\\{activeCategory !== "${category.id}"\\}`));
  }
  assert.match(source, /useState\("prepare"\)/, "開くと配信の準備のタブ");
  assert.match(source, /driveSlot/);
  assert.match(source, /logSlot/);
  assert.match(source, />準備・設定</);
  assert.match(source, /data-prompt-editor-slot/);
  assert.doesNotMatch(source, /role="alertdialog"/);
  assert.match(source, /ev\.key === "Escape"/);
  assert.match(source, /ev\.target === ev\.currentTarget/);
  assert.match(source, /previousFocusRef/);
  assert.match(source, /\[hidden\]/);
  assert.match(source, /ArrowLeft/);
  assert.match(source, /closeRequestRef/);
  assert.equal(settingsModalNextCategory("prepare", "ArrowRight"), "discord", "Discord モード Domain G: 配信の準備の次は Discord の準備");
  assert.equal(settingsModalNextCategory("prepare", "ArrowLeft"), "log");
  assert.equal(settingsModalNextCategory("memory", "Home"), "prepare");
  assert.equal(settingsModalNextCategory("prepare", "End"), "log");
  assert.equal(settingsModalNextCategory("brain-conversation", "ArrowRight"), "prepare", "古いタブの id は先頭へ");
  assert.equal(settingsModalCloseAction({ dirty: false }), "close");
  assert.equal(settingsModalCloseAction({ dirty: true }), "prompt");
  assert.equal(settingsModalFocusBoundary(0, 3, true), 2);
  assert.equal(settingsModalFocusBoundary(2, 3, false), 0);
  const visible = { closest: () => null, getAttribute: () => null };
  const hidden = { closest: () => ({}), getAttribute: () => null };
  assert.deepEqual(settingsModalFocusableNodes([visible, hidden]), [visible]);
  assert.equal(settingsModalFocusEntryTarget([hidden, visible]), visible);
  const trigger = { focusCalled: false, focus() { this.focusCalled = true; } };
  assert.equal(settingsModalFocusReturnTarget(trigger, false), trigger);
  assert.equal(settingsModalFocusReturnTarget(trigger, true), null);
});

test("Cockpit Settings keyboard/category seam: Arrow/Home/End uses guarded navigation and focuses only after acceptance", () => {
  const tabs = ["prepare", "discord", "role", "drive", "memory", "log"].map((id) => ({
    id: "cockpit-settings-tab-" + id,
    focusCount: 0,
    focus() { this.focusCount += 1; }
  }));
  const navigations = [];
  for (const [index, key, expected] of [
    [0, "ArrowRight", "discord"],
    [1, "ArrowLeft", "prepare"],
    [2, "End", "log"],
    [4, "Home", "prepare"],
    [4, "ArrowRight", "log"]
  ]) {
    const result = settingsModalKeyboardCategoryAction({
      tabs,
      currentIndex: index,
      key,
      onNavigate: (nextId, after) => {
        navigations.push({ nextId, after });
      }
    });
    assert.equal(result, expected);
    assert.equal(navigations.at(-1).nextId, expected);
    assert.equal(tabs.every((tab) => tab.focusCount === 0), true, "guard seam owns focus timing");
    navigations.at(-1).after();
    const target = tabs.find((tab) => tab.id === "cockpit-settings-tab-" + expected);
    assert.equal(target.focusCount, 1);
    for (const tab of tabs) tab.focusCount = 0;
  }

  let prompted = null;
  let proceeded = false;
  const pending = () => { proceeded = true; };
  assert.equal(settingsModalGuardedNavigation({
    dirty: true,
    action: pending,
    onPrompt: (action) => { prompted = action; }
  }), "prompt");
  assert.equal(proceeded, false);
  prompted();
  assert.equal(proceeded, true);
  let cleanProceed = false;
  assert.equal(settingsModalGuardedNavigation({
    dirty: false,
    action: () => { cleanProceed = true; },
    onPrompt: () => assert.fail("clean navigation must not prompt")
  }), "proceed");
  assert.equal(cleanProceed, true);
});

test("Cockpit Settings dirty event seam: back/category/header/Escape/backdrop routes all prompt or proceed through one guard（旧「頭脳」の種類は消した・配信の組み直し Domain E）", () => {
  const source = settingsSource();
  assert.match(source, /const requestEditorBack = .*runGuardedNavigation/);
  assert.match(source, /if \(ev\.key === "Escape"\)[\s\S]*?requestClose\(\)/);
  assert.match(source, /ev\.target === ev\.currentTarget\)[\s\S]*?requestClose\(\)/);
  assert.match(source, /closeRequestRef\.current = requestClose/);
  const eventTypes = ["back", "category-click", "category-keyboard", "close", "close"];
  const outcomes = [];
  for (const eventType of eventTypes) {
    let pending = null;
    let performed = false;
    const action = () => { performed = true; };
    outcomes.push(settingsModalEventRoute({
      eventType,
      dirty: true,
      action,
      onPrompt: (next) => { pending = next; }
    }));
    assert.equal(performed, false, `${eventType} must not silently discard a dirty draft`);
    assert.equal(typeof pending, "function", `${eventType} must provide explicit discard continuation`);
    pending();
    assert.equal(performed, true);
  }
  assert.deepEqual(outcomes, ["prompt", "prompt", "prompt", "prompt", "prompt"]);
  assert.equal(settingsModalEventRoute({ eventType: "unknown", dirty: true, action: () => {}, onPrompt: () => {} }), null);
  assert.equal(settingsModalEventRoute({ eventType: "brain", dirty: true, action: () => {}, onPrompt: () => {} }), null, "旧「頭脳」の種類は無い");
  assert.doesNotMatch(source, /"category-keyboard", "brain"/, "設定のダイアログに古い brain の種類が残らない");
});

test("Settings modal「ロール」: 今日のロールの select（配信の組み直し Domain E でロールのタブへ）、snapshot の role から選択肢・POST /api/role → snapshot 反映（配信の組み直し Domain A）", () => {
  const source = settingsSource();
  const brainPanel = source.slice(
    source.indexOf('id="cockpit-settings-panel-role"'),
    source.indexOf('id="cockpit-settings-panel-drive"')
  );
  const listSide = brainPanel.slice(brainPanel.indexOf("` : html`"));
  assert.match(listSide, /<label for="role-select">今日のロール<\/label>/);
  assert.match(listSide, /id="role-select"[\s\S]*?options=\$\{roleOptionsView\(settings && settings\.role\)\}/);
  assert.match(listSide, /class="btn-role-set"[^>]*onClick=\$\{onRoleSet\}/);
  assert.doesNotMatch(source, /\/api\/brain|brain-select|BRAIN_OPTIONS/);
  assert.match(
    source,
    /doFetch\("\/api\/role", \{[\s\S]*?body: JSON\.stringify\(\{ role \}\)[\s\S]*?rolePostErrorText\(res\)[\s\S]*?applySnapshot\(res\.j\)[\s\S]*?report\("roleSelect"\)/
  );
  // 会話指示の編集は今のロール（snapshot の role）だけ。
  assert.match(source, /const currentRole = currentRoleView\(settings && settings\.role\);/);
  assert.match(source, /conversationEditor\.save\(editorRoleId\)/);
});

test("conversation instruction editor vnode: 今のロールの性格の指示を編集・ロールの名前とモデルは読むだけ・記憶の構造なし・dialog の入れ子なし（配信の組み直し Domain A）", () => {
  const seen = { back: false, edit: false, save: false, reset: false };
  const vnode = ConversationInstructionEditor({
    roleId: "chappy",
    roleName: "チャッピー",
    brainLabel: "GPT-6.1 Sol",
    state: { draft: "custom", status: "saved", dirty: false, isOverride: true, revision: 1 },
    onBack: () => { seen.back = true; },
    onEdit: () => { seen.edit = true; },
    onSave: () => { seen.save = true; },
    onReset: () => { seen.reset = true; }
  });
  const elements = collectElements(vnode);
  assert.equal(elements.some((node) => node.props && node.props.role === "dialog"), false);
  assert.equal(elements.some((node) => node.type === "select"), false, "頭ごとの select は無い（今のロールだけ）");
  const textarea = elements.find((node) => node.type === "textarea");
  assert.equal(textarea.props.value, "custom");
  assert.equal(typeof textarea.props.onInput, "function");
  assert.equal(textarea.props.disabled, false);
  const managed = elements.find((node) => node.props && node.props.class === "conversation-instruction-managed");
  assert.ok(managed);
  const text = collectText(vnode).join("");
  assert.match(text, /チャッピー/);
  assert.match(text, /GPT-6\.1 Sol/);
  assert.match(text, /このロールの保存済みの指示/);
  // 記憶の作り直し Wave 2: 起動時に記憶を載せないので、「記憶 N 件を搭載」の記憶構造の行は無い。
  assert.doesNotMatch(text, /記憶|件を搭載/);
  assert.match(text, /次のFireから反映/);
  assert.match(text, /revision 1/);
  assert.match(text, /読み取り専用/);
  const source = readFileSync(path.join(UI_DIR, "conversation-instruction-editor.mjs"), "utf8");
  assert.doesNotMatch(source, /memory.*text|memoryBody|transcript/i);
  assert.deepEqual(seen, { back: false, edit: false, save: false, reset: false });
  // ロールが分からない間は書けない。
  const unavailable = collectElements(ConversationInstructionEditor({ roleId: null, state: { draft: "", status: "idle" } }));
  assert.equal(unavailable.find((node) => node.type === "textarea").props.disabled, true);
  assert.ok(unavailable.filter((node) => node.type === "button" && /conversation-instruction-(save|reset)/.test(node.props.class)).every((b) => b.props.disabled === true));
});

test("conversation instruction editor vnode: 魂がいつも足す教えを案内し、本文を読むだけで見せる（編集の口は無い・Wave 3 仕上げ）", () => {
  const base = {
    roleId: "chappy",
    roleName: "チャッピー",
    brainLabel: "Codex (GPT-5.6 Terra)",
    state: { draft: "custom", status: "saved", dirty: false, isOverride: true, revision: 1 },
    onEdit: () => {}
  };
  const withSkills = ConversationInstructionEditor({
    ...base,
    soulSkills: [{ name: "recall", path: "skills/recall.md", body: "過去の配信の記録を思い出したいときは <recall 頼みごと> を書けます。" }]
  });
  const text = collectText(withSkills).join("");
  assert.match(text, /このほかに、思い出す教え（skills\/recall\.md）がいつも足されています/);
  assert.match(text, /<recall 頼みごと> を書けます/);
  const elements = collectElements(withSkills);
  const section = elements.find((node) => node.props && node.props.class === "conversation-instruction-soul-skills");
  assert.ok(section, "教えの欄がある");
  const body = elements.find((node) => node.type === "pre" && node.props.class === "conversation-instruction-soul-skill-body");
  assert.ok(body, "本文は pre（読むだけ）");
  assert.equal(elements.filter((node) => node.type === "textarea").length, 1, "編集できるのは会話指示本文だけ");
  assert.equal(elements.filter((node) => node.props && typeof node.props.onInput === "function").length, 1);

  const without = ConversationInstructionEditor({ ...base });
  assert.equal(
    collectElements(without).some((node) => node.props && node.props.class === "conversation-instruction-soul-skills"),
    false,
    "教えが無ければ欄を出さない"
  );
});

test("FireButtons vnode: busy（soul 由来 / ローカル連打防止）で両ボタン disable・idle で有効", () => {
  // soul busy（applySoulState :439-440 の二重の防波堤）。
  let buttons = collectElements(
    FireButtons({ soulView: soulStatusView("thinking"), localBusy: false, onFire: () => {}, onVisionFire: () => {} })
  ).filter((n) => n.type === "button");
  assert.equal(buttons.length, 2);
  assert.ok(buttons.every((b) => b.props.disabled === true), "thinking 中は両方 disable");
  // ローカル連打防止（:556 :574 の即時 disable 相当）。
  buttons = collectElements(
    FireButtons({ soulView: soulStatusView("idle"), localBusy: true, onFire: () => {}, onVisionFire: () => {} })
  ).filter((n) => n.type === "button");
  assert.ok(buttons.every((b) => b.props.disabled === true), "POST 発射中は両方 disable");
  // idle + 非発射中は有効。文言は §7（アイコン + ラベル）。
  const vnode = FireButtons({ soulView: soulStatusView("idle"), localBusy: false, onFire: () => {}, onVisionFire: () => {} });
  buttons = collectElements(vnode).filter((n) => n.type === "button");
  assert.ok(buttons.every((b) => b.props.disabled === false), "idle は有効");
  const text = collectText(vnode).join("");
  assert.ok(text.includes("Fire"), "Fire ラベル");
  assert.ok(text.includes("Fire+視覚"), "Fire+視覚 ラベル");
});

test("SelfFirePill vnode: null は disable + not available・enabled は checked + on（controlled）", () => {
  // null（scheduler 未生成）= not available（applySelfFire :327-333）。
  let vnode = SelfFirePill({ view: selfFireToggleView(null), onChange: () => {} });
  let input = collectElements(vnode).find((n) => n.type === "input");
  assert.equal(input.props.disabled, true);
  assert.equal(input.props.checked, false);
  assert.ok(collectText(vnode).join("").includes("not available"));
  // enabled: controlled（checked は view 由来・programmatic 反映で change が発火しない構造）。
  vnode = SelfFirePill({ view: selfFireToggleView({ enabled: true }), onChange: () => {} });
  input = collectElements(vnode).find((n) => n.type === "input");
  assert.equal(input.props.disabled, false);
  assert.equal(input.props.checked, true);
  assert.equal(typeof input.props.onChange, "function");
  assert.ok(collectText(vnode).join("").includes("on"));
});

test("BargeInPill vnode: null は disable + not available・enabled は checked + on（controlled・SelfFirePill と同型）", () => {
  // null（gate 未生成）= not available（bargeInToggleView）。
  let vnode = BargeInPill({ view: bargeInToggleView(null), onChange: () => {} });
  let input = collectElements(vnode).find((n) => n.type === "input");
  assert.equal(input.props.disabled, true);
  assert.equal(input.props.checked, false);
  assert.ok(collectText(vnode).join("").includes("not available"));
  // enabled: controlled（checked は view 由来）。
  vnode = BargeInPill({ view: bargeInToggleView({ enabled: true }), onChange: () => {} });
  input = collectElements(vnode).find((n) => n.type === "input");
  assert.equal(input.props.disabled, false);
  assert.equal(input.props.checked, true);
  assert.equal(typeof input.props.onChange, "function");
  assert.ok(collectText(vnode).join("").includes("on"));
});

test("VerbositySelect vnode: verbosity prop が select の value に反映される（controlled・SelfFirePill と同型）", () => {
  // controlled: value は prop 由来（wave 計画「口数配線」§2 裁定 A）。
  let vnode = VerbositySelect({ verbosity: "chatty", onChange: () => {} });
  let select = collectElements(vnode).find((n) => n.type === "select");
  assert.equal(select.props.value, "chatty");
  assert.equal(typeof select.props.onChange, "function");
  // 未設定/null（scheduler 未生成）は "normal" 表示に畳む（server 側の未知値フォールバックと対称）。
  vnode = VerbositySelect({ verbosity: null, onChange: () => {} });
  select = collectElements(vnode).find((n) => n.type === "select");
  assert.equal(select.props.value, "normal");
  vnode = VerbositySelect({ onChange: () => {} });
  select = collectElements(vnode).find((n) => n.type === "select");
  assert.equal(select.props.value, "normal");
  // onChange は呼び出し側のハンドラをそのまま素通しする（ここでは fetch は起きない・POST 配線は
  // DrivePanel 側・onToggleSelfFire の写経）。
  let called = null;
  vnode = VerbositySelect({ verbosity: "quiet", onChange: (ev) => (called = ev) });
  select = collectElements(vnode).find((n) => n.type === "select");
  select.props.onChange({ target: { value: "chatty" } });
  assert.deepEqual(called, { target: { value: "chatty" } });
  // 3 択（VERBOSITY_OPTIONS）が option として描かれる。
  const opts = collectElements(vnode).filter((n) => n.type === "option");
  assert.deepEqual(opts.map((o) => o.props.value), ["quiet", "normal", "chatty"]);
  const text = collectText(vnode).join("");
  assert.ok(text.includes("口数"), "ラベル");
  assert.ok(text.includes("控えめ") && text.includes("ふつう") && text.includes("おしゃべり"), "3 択の表示文言");
});

test("TopBar の KILL: killed=false は「KILL」ボタン（onKill）・KILL 中の表示なし", () => {
  let killed = 0;
  let revived = 0;
  const vnode = TopBar({ soul: "idle", ears: "listening", nowMs: 0, killed: false, onKill: () => (killed += 1), onRevive: () => (revived += 1) });
  const header = collectElements(vnode).find((n) => n.type === "header");
  assert.equal(header.props.class, "top-bar");
  const button = collectElements(vnode).find((n) => n.type === "button");
  assert.equal(button.props.class, "kill-switch");
  assert.equal(collectText(button).join(""), "KILL");
  button.props.onClick();
  assert.deepEqual([killed, revived], [1, 0]);
  assert.ok(!collectText(vnode).join("").includes("KILL 中"));
});

test("TopBar の KILL: killed=true は帯を赤く（killing）・「KILL 中」+ 復帰ボタン（onRevive）", () => {
  let revived = 0;
  const vnode = TopBar({ soul: "idle", ears: "listening", nowMs: 0, killed: true, onKill: () => {}, onRevive: () => (revived += 1) });
  const header = collectElements(vnode).find((n) => n.type === "header");
  assert.equal(header.props.class, "top-bar killing");
  const button = collectElements(vnode).find((n) => n.type === "button");
  assert.equal(button.props.class, "kill-switch killed");
  assert.equal(collectText(button).join(""), "復帰");
  button.props.onClick();
  assert.equal(revived, 1);
  assert.ok(collectText(vnode).join("").includes("KILL 中"));
});

test("SettingsSelect vnode: view-logic の option 列（{value,label}）を機械的に描く", () => {
  const options = [
    { value: "MV7+", label: "MV7+" },
    { value: "FooGame", label: "FooGame (foo.exe)" }
  ];
  const vnode = SettingsSelect({ options, value: "MV7+", onChange: () => {} });
  const select = collectElements(vnode).find((n) => n.type === "select");
  assert.equal(select.props.value, "MV7+");
  const opts = collectElements(vnode).filter((n) => n.type === "option");
  assert.deepEqual(opts.map((o) => o.props.value), ["MV7+", "FooGame"]);
  assert.equal(collectText(vnode).join(""), "MV7+FooGame (foo.exe)");
});

test("SettingsSelect vnode: モデル欄の9選択肢（BRAIN_LABELS 由来）", () => {
  const options = Object.keys(BRAIN_LABELS).map((id) => ({ value: id, label: BRAIN_LABELS[id] }));
  const vnode = SettingsSelect({ options, value: "codex", onChange: () => {} });
  const select = collectElements(vnode).find((n) => n.type === "select");
  assert.equal(select.props.value, "codex");
  const opts = collectElements(vnode).filter((n) => n.type === "option");
  assert.deepEqual(opts.map((o) => o.props.value), ["claude", "claude-opus-55", "codex", "codex-56-sol", "codex-astra", "codex-61-sol", "codex-62-astra", "codex-62-sol", "codex-63-astra"]);
  assert.equal(
    collectText(vnode).join(""),
    "Claude (Opus 4.8)Claude (Opus 5.5)Codex (GPT-5.6 Terra)Codex (GPT-5.6 Sol)GPT-6 AstraGPT-6.1 SolGPT-6.2 AstraGPT-6.2 SolGPT-6.3 Astra"
  );
});

test("DrawerStatus vnode: 状態構造体（chatStatusView/channelStatusView）を色ドット付き class で描く", () => {
  // chat dead（Disconnect 無効の契約は view-logic fixture が固定・ここは描画写像のみ）。
  let vnode = DrawerStatus({ view: chatStatusView("dead") });
  let span = collectElements(vnode).find((n) => n.type === "span");
  assert.equal(span.props.class, "drawer-status chat-status dead");
  assert.equal(collectText(vnode).join(""), "dead");
  // channel connected（redact 済み URL 表示）。
  vnode = DrawerStatus({ view: channelStatusView({ configured: true, url: "ws://a/channel", connection: "connected" }) });
  span = collectElements(vnode).find((n) => n.type === "span");
  assert.equal(span.props.class, "drawer-status channel-status connected");
  assert.equal(collectText(vnode).join(""), "ws://a/channel — connected");
});

test("COCKPIT_CSS: 上の帯の KILL / 運転タブ / 設定引き出しの意匠トークン（KILL 赤枠・畳み・chevron・pill）", () => {
  assert.match(COCKPIT_CSS, /\.top-bar \.kill-switch \{[^}]*border: 1px solid var\(--down\)/, "KILL は赤枠");
  assert.ok(COCKPIT_CSS.includes(".top-bar .kill-switch.killed"), "killed 中はボタン自体も反転表示");
  assert.ok(COCKPIT_CSS.includes(".top-bar.killing"), "killed 中は上の帯全体が赤い");
  assert.ok(COCKPIT_CSS.includes(".drive-panel"), "運転タブ（旧運転バー）");
  assert.match(COCKPIT_CSS, /\.settings-drawer \{ display: none; \}/, "引き出しは普段畳む");
  assert.ok(COCKPIT_CSS.includes(".settings-drawer.open"), "⚙ で開く");
  assert.match(COCKPIT_CSS, /\.drawer-select,\s*\.verbosity-select \{[^}]*appearance: none/, "select は chevron 付き（§7）");
  assert.ok(COCKPIT_CSS.includes(".self-fire-pill"), "自発トグルは pill（§7）");
  assert.ok(COCKPIT_CSS.includes(".barge-in-pill"), "barge-in トグルも pill（「朗読と合いの手」・self-fire pill 写経）");
  assert.match(COCKPIT_CSS, /\.drawer-status::before \{[^}]*border-radius: 50%/, "状態は色ドット + 文言（§7）");
  assert.match(COCKPIT_CSS, /\.err \{ color: var\(--down\); \}/, "エラー欄（旧 .err の意味論継承）");
});

// ── 操縦席の文字起こし選択（cockpit-stt-selection.md §4.2）──

test("transcript: you の行には遅延を出さない（whisper / ElevenLabs とも）・soul 行の (Ns · brain) は従来どおり", () => {
  let feed = feedWithTranscript(emptyFeed(), { speaker: "you", text: "こんにちは", latencyMs: 1500, appendedAtMs: T0 }, T1);
  assert.equal(feed.rows[0].latText, null);
  feed = feedWithTranscript(emptyFeed(), { text: "speaker 欠落も you", latencyMs: 900, appendedAtMs: T0 }, T1);
  assert.equal(feed.rows[0].latText, null);
  feed = feedAfterSseEvent(emptyFeed(), "transcript", { speaker: "you", text: "x", latencyMs: 480, appendedAtMs: T0 }, T1);
  assert.equal(feed.rows[0].latText, null);
  feed = feedWithTranscript(emptyFeed(), { speaker: "soul", text: "はい", latencyMs: 2345, brain: "claude", appendedAtMs: T0 }, T1);
  assert.equal(feed.rows[0].latText, "(2.3s · claude)");
});

test("HealthLine（ログのタブ）: stt（方式と状態）を whisper 死活に足して出し・マイク名は listening の間だけ出す", () => {
  const base = {
    health: { whisper: { status: "unknown", reason: null }, ffmpeg: { status: "up", reason: null } },
    audioDevice: { name: "MV7+" }
  };
  const listening = collectText(
    HealthLine({
      ...base,
      ears: "listening",
      stt: { engine: "elevenlabs", status: "up", reason: null },
      device: "マイク (2- Shure MV7+)"
    })
  ).join("");
  assert.ok(listening.includes("stt: ElevenLabs up"), listening);
  assert.ok(!listening.includes("whisper:"), "ElevenLabs のときは whisper の死活を出さない（whisper のときだけ）");
  assert.ok(listening.includes("mic: マイク (2- Shure MV7+)"));
  const reconnecting = collectText(
    HealthLine({ ...base, ears: "listening", stt: { engine: "elevenlabs", status: "reconnecting", reason: null }, device: "Mic" })
  ).join("");
  assert.ok(reconnecting.includes("stt: ElevenLabs reconnecting"));
  const starting = collectText(
    HealthLine({ ...base, ears: "starting", stt: { engine: "whisper", status: "unknown", reason: null }, device: "Mic" })
  ).join("");
  assert.ok(starting.includes("Starting"));
  assert.ok(!starting.includes("mic:"), "起動中・停止中はマイク名を出さない");
  const stopped = collectText(HealthLine({ ...base, ears: "stopped", stt: null, device: "Mic" })).join("");
  assert.ok(!stopped.includes("mic:"));
  assert.ok(!stopped.includes("stt:"), "stt が無ければ出さない");
  assert.ok(stopped.includes("whisper:"), "stt が無ければ whisper の死活は今どおり出す");
});

test("HealthLine（ログのタブ）: whisper 以外（Zipformer / Parakeet / ElevenLabs）のときは whisper の死活を出さない", () => {
  const base = {
    health: { whisper: { status: "unknown", reason: null }, ffmpeg: { status: "up", reason: null } },
    audioDevice: { name: "MV7+" },
    ears: "listening",
    device: "Mic"
  };
  for (const [engine, label] of [["zipformer", "Zipformer"], ["parakeet", "Parakeet"], ["elevenlabs", "ElevenLabs"]]) {
    const text = collectText(HealthLine({ ...base, stt: { engine, status: "up", reason: null } })).join("");
    assert.ok(!text.includes("whisper:"), `${engine}: whisper の項目は出さない`);
    assert.ok(text.includes("ffmpeg:"), "ffmpeg は残す");
    assert.ok(text.includes(`stt: ${label} up`), text);
  }
  const whisper = collectText(HealthLine({ ...base, stt: { engine: "whisper", status: "up", reason: null } })).join("");
  assert.ok(whisper.includes("whisper:"));
});

test("COCKPIT_CSS: 文字起こしの繋ぎ直し中（.hstat.reconnecting）は黄色（--speaking）", () => {
  assert.match(COCKPIT_CSS, /\.hstat\.reconnecting \{ color: var\(--speaking\)/);
});

test("HealthLine（ログのタブ）: tts（声の方式と状態）を stt の隣に出し・engine を用意する前（unknown）は出さない", () => {
  const base = {
    health: { whisper: { status: "unknown", reason: null }, ffmpeg: { status: "up", reason: null } },
    audioDevice: { name: "MV7+" },
    ears: "listening",
    stt: { engine: "elevenlabs", status: "up", reason: null },
    device: "Mic"
  };
  const up = collectText(HealthLine({ ...base, tts: { engine: "elevenlabs", status: "up", reason: null } })).join("");
  assert.ok(up.includes("tts: ElevenLabs up"), up);
  const rec = collectText(HealthLine({ ...base, tts: { engine: "elevenlabs", status: "reconnecting", reason: null } })).join("");
  assert.ok(rec.includes("tts: ElevenLabs reconnecting"));
  const aivis = collectText(HealthLine({ ...base, tts: { engine: "aivis", status: "up", reason: null } })).join("");
  assert.ok(aivis.includes("tts: AivisSpeech up"));
  const unknown = collectText(HealthLine({ ...base, tts: { engine: "aivis", status: "unknown", reason: null } })).join("");
  assert.ok(!unknown.includes("tts:"));
  assert.ok(!collectText(HealthLine(base)).join("").includes("tts:"), "tts が無ければ出さない");
});

test("声の方式は配信の準備から外れてロールの声になった（配信の組み直し Domain E）: 「配信を始める」は ttsEngine を送らず、ロールの編集に声の方式・話者・声の id", () => {
  const source = settingsSource();
  assert.doesNotMatch(source, /id="tts-engine-select"/, "配信の準備に声の方式の select は無い");
  assert.doesNotMatch(source, /ttsSelected|ttsEditedRef|ttsEngineSelection/);
  assert.match(source, /postJson\("\/api\/stream\/start", \{ device \}\)/);
  const rolePanel = source.slice(source.indexOf('id="cockpit-settings-panel-role"'), source.indexOf('id="cockpit-settings-panel-drive"'));
  assert.match(rolePanel, /<label for="role-voice-engine-select">声<\/label>/);
  assert.match(rolePanel, /options=\$\{ROLE_VOICE_ENGINE_OPTIONS\}/);
  assert.match(rolePanel, /<label for="role-aivis-speaker">AivisSpeech の話者<\/label>/);
  assert.match(rolePanel, /<label for="role-elevenlabs-voice">ElevenLabs の声の id<\/label>/);
  const app = readFileSync(path.join(UI_DIR, "app.mjs"), "utf8");
  assert.doesNotMatch(app, /ttsEngine=\$\{tts \? tts\.engine : null\}/, "設定のダイアログへ声の方式を渡さない");
  assert.match(app, /if \(s\.tts\) setTts\(s\.tts\)/);
  assert.match(app, /<\$\{HealthLine\}[^>]*tts=\$\{tts\}/, "ログのタブの健康 1 行の tts: は今のまま");
});

test("画面履歴ログは最新の画像グループを残し、上限を超えた画像を解放する", () => {
  let feed = emptyFeed();
  const frames = [-990, -482, 0].map((offsetMs) => ({ offsetMs, jpegBase64: "a" }));
  for (let fireId = 1; fireId <= 100; fireId++) {
    feed = feedWithVisionMarker(feed, { title: "Game", fireId, frames }, fireId);
  }
  assert.equal(feed.rows.length, 100);
  assert.equal(feed.rows.flatMap((row) => row.frames).filter((frame) => frame.src).length, 24);
  assert.equal(feed.rows[91].imagesUnavailable, true);
  assert.deepEqual(feed.rows.at(-1).frames.map((frame) => frame.label), ["-990 ms", "-482 ms", "現在"]);

  const jpegBase64 = "a".repeat(3 * 1024 * 1024);
  for (let fireId = 101; fireId <= 105; fireId++) {
    feed = feedWithVisionMarker(feed, { fireId, frames: [{ offsetMs: 0, jpegBase64 }] }, fireId);
  }
  assert.equal(feed.rows.flatMap((row) => row.frames).filter((frame) => frame.src).length, 4);
  assert.equal(feed.rows[100].frames[0].src, null);

  const oversized = { offsetMs: -485, jpegBase64: "a".repeat(12 * 1024 * 1024 + 1) };
  feed = feedWithVisionMarker(feed, { fireId: 106, frames: [oversized, frames.at(-1)] }, 106);
  assert.deepEqual(feed.rows.at(-1).frames, [{ label: "-485 ms", src: null }, { label: "現在", src: null }]);
  assert.equal(feed.rows[104].frames[0].src.length > jpegBase64.length, true);
});
