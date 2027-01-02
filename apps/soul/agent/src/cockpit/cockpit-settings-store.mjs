// @ts-check
/**
 * デバイス選択 / Channel URL の file-backed 永続化（S2.5 Domain B・S3 追撃 domain-c で拡張）— apps/soul/agent。
 *
 * Domain A の SettingsStore 契約（waves/s2.5/domain-a.md §5）の **file-backed 実体**:
 *   getLastDevice(): 起動時の初期選択 / start の device 省略時フォールバック。
 *   setLastDevice(device): start 成功時に raw デバイス名を記憶。
 *   getLastChannelUrl(): 起動時の Channel URL 初期値（操縦席の後入力を次回起動で復元）。
 *   setLastChannelUrl(url): 操縦席から URL を設定/変更したときに記憶（token を含むためこのファイルは
 *     .gitignore 済み・既定 `apps/soul/agent/cockpit-settings.local.json`・コミットしない）。
 *   getVisionTarget(): 視覚発火の対象ウインドウタイトルの初期値（S5「目が開く」・operator/domain-c.md）。
 *   setVisionTarget(title): 操縦席で対象ウインドウを選んだときに記憶（次回起動で復元）。token を
 *     含まない平文タイトルだが、同一ファイル・同一マージ規律に乗せる（新キー 1 個で済む構造）。
 *   getAudioDevice(): 魂の声の出力デバイス名の初期値（S6「会話が続く」・operator/domain-d.md）。
 *   setAudioDevice(name): 操縦席で出力デバイスを選んだときに記憶（次回起動で復元）。token を含まない
 *     平文デバイス名だが、同一ファイル・同一マージ規律に乗せる（vision target と同型の新キー 1 個）。
 *   getSelfFireEnabled(): 自発発火（呼びかけ/区切り/沈黙）ON/OFF の初期値（S6・operator/domain-d.md）。
 *     未記憶（null）は「既定値にフォールバック」を呼び出し側（cockpit.mjs）に委ねる（bool の
 *     有無を区別するため asStringOrNull は使わない）。
 *   setSelfFireEnabled(enabled): 操縦席でトグルしたときに記憶（次回起動で復元）。
 *   getBargeInEnabled(): 「朗読と合いの手」barge-in トグルの初期値（既定 ON・裁定 1）。
 *     未記憶（null）は「既定値にフォールバック」を呼び出し側（cockpit.mjs）に委ねる
 *     （getSelfFireEnabled と同型・bool の有無を区別）。
 *   setBargeInEnabled(enabled): 操縦席でトグルしたときに記憶（次回起動で復元）。
 *   getChatSource(): 視聴者チャット合流の配信 URL/ID の初期値（S7「視聴者が混ざる」・waves/s7/domain-c.md）。
 *     操縦席で Connect chat した配信 source を次回起動で復元し、入力欄の既定にする。YouTube の
 *     公開 URL/ID（token を含まない平文）だが、同一ファイル・同一マージ規律に乗せる（vision target と
 *     同型の新キー 1 個）。
 *   setChatSource(source): 操縦席で Connect chat したときに記憶（次回起動で復元）。
 *   getVerbosityMode(): 口数モード（quiet/normal/chatty）の初期値（wave 計画「口数配線」§2 裁定 A）。
 *     未記憶/未知値のフォールバックは呼び出し側（cockpit.mjs の createVerbosityHooks）に委ねる
 *     （vision target と同型の文字列キー・asStringOrNull）。
 *   setVerbosityMode(mode): 操縦席で口数モードを切替えたときに記憶（次回起動で復元）。
 *   getBrainChoice(): 頭脳の選択（claude/codex・多頭化 Domain B・brain-swap-wave-plan.md §3）。配信の組み直し
 *     Domain A からは読むだけ（ロールへの引っ越しの元と、roleChoice が無いときの初めのロールの選び方）。
 *   setBrainChoice(choice): 古い口（配信の組み直し Domain A から操縦席は書かない）。
 *   getRoleChoice() / setRoleChoice(roleId): 今選んでいるロールの id（配信の組み直し Domain A・cockpit.mjs の
 *     createRoleHooks が読み書きする。ロールの中身は roles/<id>/ にある）。
 *   （配信間記憶の ON/OFF（memoryEnabled）は記憶の作り直し Wave 2 で撤去。古いファイルにキーが残っていても読まない。）
 *   getSttEngine(): 文字起こしの方式（whisper / elevenlabs）の初期値（操縦席の文字起こし選択・
 *     cockpit-stt-selection.md）。未記憶/未知値のフォールバック（既定 whisper）は呼び出し側（cockpit.mjs）
 *     に委ねる（verbosityMode と同型の文字列キー・asStringOrNull）。キーそのものはここに置かない
 *     （キーは .env.elevenlabs.local・選択だけを記憶する）。
 *   setSttEngine(engine): 配信に使う方式を記憶（次回起動で復元）。
 *   getStreamOcrEnabled() / setStreamOcrEnabled(enabled): 配信のゲーム画面文字起こしの設定（既定 true）。
 *   getTtsEngine(): 声の方式（aivis / elevenlabs）の初期値（声の差し替え Wave 3 Domain E・
 *     voice-swap-wave-plan.md §3）。未記憶/未知値のフォールバック（既定 aivis）は呼び出し側（cockpit.mjs の
 *     createTtsEngineHooks）に委ねる（sttEngine の写経・asStringOrNull）。キーはここに置かない。
 *   setTtsEngine(engine): 耳の Start 時に選んでいた声の方式を記憶（次回起動で復元）。
 *   getSpeakStartMode(): 話し始めの方式（classic / speak-now）の初期値（speak-now 合意 §5）。未記憶/未知値の
 *     フォールバック（初回既定 speak-now）は呼び出し側（cockpit.mjs の createSpeakStartHooks）に委ねる
 *     （verbosityMode と同型の文字列キー・asStringOrNull）。
 *   setSpeakStartMode(mode): 操縦席で話し始めの方式を切替えたときに記憶（次回起動で復元）。
 *   getCommentBusyPolicy(): 忙しい間に届いたコメントの扱い（hold = あとで拾う / drop = 見逃す）の初期値
 *     （コメント反応の合意 discussion/ai-cohost/decisions/comment-react/integration.md §2）。未記憶/未知値の
 *     フォールバック（既定 hold）は呼び出し側（cockpit.mjs の createCommentBusyHooks）に委ねる。
 *   setCommentBusyPolicy(policy): 操縦席で切替えたときに記憶（次回起動で復元）。
 *   getCommentHold(): あとで拾うの鮮度（秒）と件数（`{ maxAgeSec, maxCount }`・各 null = 既定）。操縦席に
 *     ツマミは置かず、このファイルのキー `commentHoldMaxAgeSec` / `commentHoldMaxCount` を手で書き換えて
 *     次回起動から効かせる（合意 §2「秒数と件数は設定で変えられるようにする」の最小の形）。
 *   getBackchannelMinIntervalSec(): speak-now の相槌どうしの最小間隔（秒・null = 既定 8 秒）。getCommentHold と
 *     同じく操縦席にツマミは置かず、このファイルのキー `backchannelMinIntervalSec` を手で書き換えて次回起動から
 *     効かせる（discussion/ai-cohost/decisions/speak-now/backchannel.md §2「秒数は設定で変えられるようにする」）。
 *     0 は「歯止めなし」として有効（間隔なので 0 も意味を持つ）。数でない・負は null。
 *   getLatencyThresholds(): 返事の遅延の合計の「遅い」しきい値（秒・`{ warnSec, alertSec }`・各 null = 既定 4 / 6 秒）。
 *     操縦席にツマミは置かず、このファイルのキー `latencyWarnSec` / `latencyAlertSec` を手で書き換えて次回起動から
 *     効かせる（discussion/ai-cohost/implementation/screens/cockpit-glance-redesign.md §9.1「秒数は設定で変えられる」）。
 *     正の数でなければ null。
 *   getContextCompaction(): Codex の頭の隙間で手動の圧縮（context-growth-2026-10.md §6・§8）の目安
 *     （`{ thresholdTokens, quietSec, minIntervalMin }`・各 null = 既定 20 万トークン / 3 秒 / 10 分）。
 *     `compactThresholdTokens`（圧縮を始める大きさ = 直近の入力トークン・整数で 5 万〜45 万）は操縦席の設定
 *     （頭脳・会話のタブ）から setCompactThresholdTokens で書き、起動時にも読む。`compactQuietSec`（0 以上）/
 *     `compactMinIntervalMin`（0 以上）は操縦席にツマミを置かず、手で書き換えて次回起動から効かせる。
 *     範囲外・数でない値は null。旧キー `compactThresholdRatio`（窓に対する割合）は廃止（読まない）。
 *   setCompactThresholdTokens(tokens): 操縦席で圧縮を始める大きさを変えたときに記憶（次回起動で復元）。
 *     範囲外は null（= 既定）として書く。あわせて旧キー `compactThresholdRatio` をファイルから消す。
 *   getCodexFastMode(): ①チャッピーの Codex の頭の fast（service tier "priority"）の ON/OFF の初期値（操縦席の
 *     「頭脳・会話」タブ・2026-10-27 合意）。未記憶（null）は既定（OFF）へのフォールバックを呼び出し側（cockpit.mjs の
 *     createCodexFastHooks）に委ねる（getBargeInEnabled と同型・bool の有無を区別）。
 *   setCodexFastMode(enabled): 操縦席で切り替えたときに記憶（次回起動で復元）。キー `codexFastMode`。
 *   getDiscordPrep(): Discord の準備（Discord モード Domain D・discord-mode.md §6.3・§9）= `{ guildId, channelId, sttEngine }`
 *     （各 string | null）。キー `discordGuildId` / `discordChannelId` / `discordSttEngine`。サーバーやチャンネルの id は
 *     コミットしない（このファイルは .gitignore 済み・discord-mode.md §10）。未記憶/未知値のフォールバック（文字起こしの既定 whisper・
 *     id の形の確かめ）は呼び出し側（src/discord/discord-experience.mjs）に委ねる（sttEngine と同型・asStringOrNull）。配信の
 *     文字起こしの選択（sttEngine）とは別に持つ。
 *   setDiscordPrep(patch): 操縦席の Discord の準備で選んだときに記憶（渡したキーだけ書く・null で消す）。
 *   getDiscordVisionTarget(): Discord の場の見る窓（目）のタイトル（Discord モード Domain G・discord-mode.md §4.3 の 7・§9）。
 *     キー `discordVisionTarget`。配信の見る窓（visionTarget）とは別に持つ。未記憶は null（Discord の場で目を起こさない）。
 *     空白だけなら解除。長さの確認は呼び出し側（src/discord/discord-experience.mjs）に委ねる。
 *   setDiscordVisionTarget(title): 操縦席の Discord の準備で選んだときに記憶（null で消す）。
 *   getLocalStt(): ローカルの文字起こし（Parakeet / Zipformer・local-stt-wave-plan.md §1 の 5）の設定
 *     （`{ threads, preRollMs, silencePadMs, hotwords }`・既定 2 / 200ms / 300ms / ["チャッピー", "コーディ"]）。
 *     操縦席にツマミは置かず、このファイルのキー `localSttThreads`（整数 1〜16）/ `localSttPreRollMs`（本物の音を
 *     前に含める長さ・0〜1000）/ `localSttSilencePadMs`（前後に足す作り物の無音・0〜1000）/ `localSttHotwords`
 *     （文字列の配列・Zipformer のみ効く・空配列 = なし）/ `localSttHotwordsScore`（hotwords の強さ・0.1〜10・既定 1.5）
 *     を手で書き換える。咳払いの落とし（段階 2・cough-filter-stage2-plan.md §1・§2 の 8）の `localSttCoughMaxChars`
 *     （判定にかける文字数の上限・整数 0〜10・既定 4・0 = 判定しない）/ `localSttCoughSpeechThreshold`（Speech の確率の線・
 *     0〜1・既定 0.1・0 = 落とさない）も同じ扱い（画面には出さない）。範囲外・型違いは既定。耳の Start ごとに
 *     読むので、次の Start から効く。
 *
 * ── read-modify-write（S3 追撃 domain-c・S5 で visionTarget・S6 で audioDevice/selfFireEnabled・
 *    S7 で chatSource も同居）───
 *  lastDevice と lastChannelUrl（+ S5: visionTarget・S6: audioDevice/selfFireEnabled・S7: chatSource）は
 *  同一 JSON に同居する。set は必ず既存内容を読んでマージしてから書く（片方の set が他方を消さない）。
 *  読めない/壊れた JSON は空オブジェクト扱いで続行する。
 *
 * ── 失敗寛容（契約 §5）─────────────────────────────────────────────
 *  読めない/壊れた JSON → get は null。書けない（ディスク I/O 失敗）→ set は握って続行（起動を止めない）。
 *  設定は「あれば復元・無くても起動」の運用面補助であって正本ではない。
 *
 * ── テスト非汚染 ─────────────────────────────────────────────────
 *  保存パスは `options.path` で注入可能。テストは OS temp を使い、実マイク選択の実ファイルに触れない。
 *
 * 同期実装（`node:fs` の *Sync）。Domain A サーバは get/set を await するため同期でも Promise でも動く。
 */

import { randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CONVERSATION_INSTRUCTION_BRAIN_IDS,
  resolveConversationInstructionProfile
} from "../mind/fire-orchestrator.mjs";
import { normalizeWindowTitle } from "../eyes/window-title.mjs";
import { normalizeVisionHistorySettings } from "../eyes/vision-history.mjs";
import { normalizeCompactThresholdTokens } from "../mind/context-compactor.mjs";
import { normalizeLocalSttSettings } from "../ears/local-stt/local-stt-engines.mjs";
import { normalizeLongTermIntuitionSettings } from "../long-term-intuition/settings.mjs";
import { validLongTermPreference } from "./long-term-intuition-control.mjs";
import { normalizeVoiceIntuitionSettings, validVoiceLevel } from "./view-logic/voice-intuition.mjs";

const here = dirname(fileURLToPath(import.meta.url));

/** 既定の保存先（`apps/soul/agent/cockpit-settings.local.json`・.gitignore 対象・コミットしない）。 */
export const DEFAULT_SETTINGS_PATH = join(here, "..", "..", "cockpit-settings.local.json");

/** Additive, version-tolerant key for per-technical-brain instruction overrides. */
export const CONVERSATION_INSTRUCTIONS_SETTINGS_KEY = "conversationInstructions";

/**
 * file-backed settings store を作る（失敗寛容・パス注入可能・read-modify-write）。
 * @param {object} [options]
 * @param {string} [options.path=DEFAULT_SETTINGS_PATH]  JSON 保存先（テストは temp を注入）。
 * @returns {{
 *   getLastDevice: () => string | null;
 *   setLastDevice: (device: string | null) => void;
 *   getLastChannelUrl: () => string | null;
 *   setLastChannelUrl: (url: string | null) => void;
 *   getVisionTarget: () => string | null;
 *   getVisualIntuitionSettings: () => { stream: boolean; discord: boolean };
 *   setVisualIntuitionEnabled: (venue: "stream" | "discord", enabled: boolean) => boolean;
 *   getVoiceIntuitionSettings: () => { stream: import("./view-logic/voice-intuition.mjs").VoiceLevel; discord: import("./view-logic/voice-intuition.mjs").VoiceLevel };
 *   getVoiceIntuitionConnected: () => boolean;
 *   setVoiceIntuitionLevel: (venue: "stream" | "discord", level: import("./view-logic/voice-intuition.mjs").VoiceLevel) => boolean;
 *   getScreenGazeSettings: () => { stream: boolean; discord: boolean };
 *   setScreenGazeEnabled: (venue: "stream" | "discord", enabled: boolean) => boolean;
 *   getLongTermIntuitionSettings: () => ReturnType<typeof normalizeLongTermIntuitionSettings>;
 *   setLongTermIntuitionSettings: (venue: "stream" | "discord", value: { enabled: boolean; threshold: number }) => boolean;
 *   getVisionHistory: () => ReturnType<typeof normalizeVisionHistorySettings>;
 *   setVisionHistory: (value: unknown) => void;
 *   getWindowProcess: (kind: "stream" | "discord") => string | null;
 *   setVisionTarget: (title: string | null, processName?: string | null) => void;
 *   getAudioDevice: () => string | null;
 *   setAudioDevice: (name: string | null) => void;
 *   getSelfFireEnabled: () => boolean | null;
 *   setSelfFireEnabled: (enabled: boolean) => void;
 *   getBargeInEnabled: () => boolean | null;
 *   setBargeInEnabled: (enabled: boolean) => void;
 *   getChatSource: () => string | null;
 *   setChatSource: (source: string | null) => void;
 *   getVerbosityMode: () => string | null;
 *   setVerbosityMode: (mode: string | null) => void;
 *   getBrainChoice: () => string | null;
 *   setBrainChoice: (choice: string | null) => void;
 *   getRoleChoice: () => string | null;
 *   setRoleChoice: (roleId: string | null) => void;
 *   getSttEngine: () => string | null;
 *   setSttEngine: (engine: string | null, options?: { strict?: boolean }) => void;
 *   getStreamOcrEnabled: () => boolean;
 *   setStreamOcrEnabled: (enabled: boolean) => void;
 *   getDirectAudioSettings: () => { stream: boolean; discord: boolean };
 *   setDirectAudioEnabled: (experience: "stream" | "discord", enabled: boolean) => boolean;
 *   getWindowAudioSettings: () => { stream: boolean; discord: boolean };
 *   setWindowAudioEnabled: (experience: "stream" | "discord", enabled: boolean) => boolean;
 *   getTtsEngine: () => string | null;
 *   setTtsEngine: (engine: string | null) => void;
 *   getSpeakStartMode: () => string | null;
 *   setSpeakStartMode: (mode: string | null) => void;
 *   getCommentBusyPolicy: () => string | null;
 *   setCommentBusyPolicy: (policy: string | null) => void;
 *   getCommentHold: () => { maxAgeSec: number | null; maxCount: number | null };
 *   getBackchannelMinIntervalSec: () => number | null;
 *   getLatencyThresholds: () => { warnSec: number | null; alertSec: number | null };
 *   getContextCompaction: () => { thresholdTokens: number | null; quietSec: number | null; minIntervalMin: number | null };
 *   setCompactThresholdTokens: (tokens: number | null) => void;
 *   getCodexFastMode: () => boolean | null;
 *   setCodexFastMode: (enabled: boolean) => void;
 *   getDiscordPrep: () => { guildId: string | null; channelId: string | null; sttEngine: string | null };
 *   setDiscordPrep: (patch: { guildId?: string | null; channelId?: string | null; sttEngine?: string | null }) => void;
 *   getDiscordVisionTarget: () => string | null;
 *   setDiscordVisionTarget: (title: string | null, processName?: string | null) => void;
 *   getLocalStt: () => { threads: number; preRollMs: number; silencePadMs: number; hotwords: string[]; hotwordsScore: number; coughMaxChars: number; coughSpeechThreshold: number };
 *   getConversationInstructionOverrides: () => Record<string, string>;
 *   getConversationInstruction: (brainId: string) => string | null;
 *   getConversationInstructionProfile: (brainId: string) => object;
 *   setConversationInstruction: (brainId: string, instruction: string) => boolean;
 *   resetConversationInstruction: (brainId: string) => boolean;
 * }}
 */
export function createFileSettingsStore(options = {}) {
  const filePath = options.path ?? DEFAULT_SETTINGS_PATH;

  /** 既存 JSON を丸ごと読む（未作成 / 読めない / 壊れた JSON → {}）。 */
  function readAll() {
    try {
      const parsed = JSON.parse(readFileSync(filePath, "utf8"));
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  /** 既存内容をマージして書く（片方の set がもう片方を消さない）。書き込み失敗は握る。 */
  function writeMerged(/** @type {Record<string, any>} */ patch) {
    try {
      const merged = { ...readAll(), ...patch };
      mkdirSync(dirname(filePath), { recursive: true });
      writeFileSync(filePath, `${JSON.stringify(merged, null, 2)}\n`, "utf8");
    } catch {
      // ディスク書き込み失敗は起動を止めない（契約 §5・握って続行）。
    }
  }

  /**
   * Variant for operations that acknowledge persistence before applying a change.
   * @param {Record<string, any>} patch
   * @returns {boolean}
   */
  function writeMergedStrict(patch) {
    const merged = { ...readAll(), ...patch };
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, `${JSON.stringify(merged, null, 2)}\n`, "utf8");
    return true;
  }

  /** @param {Record<string, unknown>} patch */
  function writePreference(patch) {
    let existing = {};
    try {
      existing = JSON.parse(readFileSync(filePath, "utf8"));
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code !== "ENOENT") throw error;
    }
    if (!existing || typeof existing !== "object" || Array.isArray(existing)) {
      throw new TypeError("cockpit settings must be a JSON object");
    }

    const directory = dirname(filePath);
    const temporaryPath = join(directory, `.cockpit-settings-${randomUUID()}.tmp`);
    const json = `${JSON.stringify({ ...existing, ...patch }, null, 2)}\n`;
    mkdirSync(directory, { recursive: true });
    const fd = openSync(temporaryPath, "wx", 0o600);
    try {
      try {
        writeFileSync(fd, json, "utf8");
      } finally {
        closeSync(fd);
      }
      renameSync(temporaryPath, filePath);
    } catch (error) {
      rmSync(temporaryPath, { force: true });
      throw error;
    }
    return true;
  }

  /** @param {any} value */
  const asStringOrNull = (value) => (typeof value === "string" && value.length > 0 ? value : null);

  /**
   * Read both the current `{ version, overrides }` shape and the historical
   * direct-map shape. Unknown ids, empty strings, and malformed values are
   * ignored so an old/corrupt settings file cannot erase the default prompt.
   * @returns {Record<string, string>}
   */
  function readConversationInstructionOverrides() {
    const raw = readAll()[CONVERSATION_INSTRUCTIONS_SETTINGS_KEY];
    if (raw == null || typeof raw !== "object" || Array.isArray(raw)) return {};
    const candidate =
      raw.overrides && typeof raw.overrides === "object" && !Array.isArray(raw.overrides)
        ? raw.overrides
        : raw;
    /** @type {Record<string, string>} */
    const result = {};
    for (const id of CONVERSATION_INSTRUCTION_BRAIN_IDS) {
      const value = candidate[id];
      if (typeof value === "string" && value.trim().length > 0) {
        result[id] = value;
      }
    }
    return result;
  }

  /** @param {Record<string, string>} overrides */
  function writeConversationInstructionOverrides(overrides) {
    /** @type {Record<string, string>} */
    const normalized = {};
    for (const id of CONVERSATION_INSTRUCTION_BRAIN_IDS) {
      const value = overrides[id];
      if (typeof value === "string" && value.trim().length > 0) normalized[id] = value;
    }
    return writeMergedStrict({
      [CONVERSATION_INSTRUCTIONS_SETTINGS_KEY]: { version: 1, overrides: normalized }
    });
  }

  return {
    getLastDevice() {
      return asStringOrNull(readAll().lastDevice);
    },
    /** @param {string | null} device */
    setLastDevice(device) {
      writeMerged({ lastDevice: device ?? null });
    },
    getLastChannelUrl() {
      return asStringOrNull(readAll().lastChannelUrl);
    },
    /** @param {string | null} url */
    setLastChannelUrl(url) {
      writeMerged({ lastChannelUrl: url ?? null });
    },
    getVisualIntuitionSettings() {
      const all = readAll();
      return { stream: all.streamVisualIntuitionEnabled !== false, discord: all.discordVisualIntuitionEnabled !== false };
    },
    setVisualIntuitionEnabled(venue, enabled) {
      if ((venue !== "stream" && venue !== "discord") || typeof enabled !== "boolean") {
        throw new TypeError("invalid visual intuition preference");
      }
      return writePreference({ [venue + "VisualIntuitionEnabled"]: enabled });
    },
    getVoiceIntuitionSettings() {
      const all = readAll();
      return normalizeVoiceIntuitionSettings({ stream: all.streamVoiceIntuitionLevel, discord: all.discordVoiceIntuitionLevel });
    },
    // 声の直観を本人につなぐか。最初の配信で件数を見るまでは記録だけにする（画面なし・設定ファイルのキー）。
    getVoiceIntuitionConnected() {
      return readAll().voiceIntuitionConnected === true;
    },
    setVoiceIntuitionLevel(venue, level) {
      if ((venue !== "stream" && venue !== "discord") || !validVoiceLevel(level)) {
        throw new TypeError("invalid voice intuition preference");
      }
      return writePreference({ [venue + "VoiceIntuitionLevel"]: level });
    },
    getScreenGazeSettings() {
      const all = readAll();
      return { stream: all.streamScreenGazeEnabled !== false, discord: all.discordScreenGazeEnabled !== false };
    },
    setScreenGazeEnabled(venue, enabled) {
      if ((venue !== "stream" && venue !== "discord") || typeof enabled !== "boolean") {
        throw new TypeError("invalid screen gaze preference");
      }
      return writePreference({ [venue + "ScreenGazeEnabled"]: enabled });
    },
    getLongTermIntuitionSettings() {
      const all = readAll();
      return normalizeLongTermIntuitionSettings({
        stream: all.streamLongTermIntuition, discord: all.discordLongTermIntuition
      });
    },
    setLongTermIntuitionSettings(venue, value) {
      if (!validLongTermPreference(venue, value)) throw new TypeError("invalid long-term intuition preference");
      return writePreference({ [venue + "LongTermIntuition"]: { enabled: value.enabled, threshold: value.threshold } });
    },
    getVisionHistory() {
      return normalizeVisionHistorySettings(readAll().visionHistory);
    },
    setVisionHistory(value) {
      writeMergedStrict({ visionHistory: normalizeVisionHistorySettings(value) });
    },

    getWindowProcess(kind) {
      return asStringOrNull(readAll()[kind === "discord" ? "discordVisionProcess" : "visionProcess"]);
    },
    getVisionTarget() {
      return normalizeWindowTitle(readAll().visionTarget);
    },
    /** @param {string | null} title */
    setVisionTarget(title, processName = null) {
      writeMerged({ visionTarget: normalizeWindowTitle(title), visionProcess: title ? processName : null });
    },
    getAudioDevice() {
      return asStringOrNull(readAll().audioDevice);
    },
    /** @param {string | null} name */
    setAudioDevice(name) {
      writeMerged({ audioDevice: name ?? null });
    },
    getSelfFireEnabled() {
      const v = readAll().selfFireEnabled;
      return typeof v === "boolean" ? v : null;
    },
    /** @param {boolean} enabled */
    setSelfFireEnabled(enabled) {
      writeMerged({ selfFireEnabled: enabled === true });
    },
    getBargeInEnabled() {
      const v = readAll().bargeInEnabled;
      return typeof v === "boolean" ? v : null;
    },
    /** @param {boolean} enabled */
    setBargeInEnabled(enabled) {
      writeMerged({ bargeInEnabled: enabled === true });
    },
    getChatSource() {
      return asStringOrNull(readAll().chatSource);
    },
    /** @param {string | null} source */
    setChatSource(source) {
      writeMerged({ chatSource: source ?? null });
    },
    getVerbosityMode() {
      return asStringOrNull(readAll().verbosityMode);
    },
    /** @param {string | null} mode */
    setVerbosityMode(mode) {
      writeMerged({ verbosityMode: mode ?? null });
    },
    getBrainChoice() {
      return asStringOrNull(readAll().brainChoice);
    },
    /** @param {string | null} choice */
    setBrainChoice(choice) {
      writeMerged({ brainChoice: choice ?? null });
    },
    // 配信の組み直し Domain A: 今選んでいるロールの id（ロールの中身は roles/<id>/ にあり、ここは選択だけ）。
    // 頭の選択（brainChoice）はもう読まない（引っ越しの元と、roleChoice が無いときの初めの選び方にだけ使う）。
    getRoleChoice() {
      return asStringOrNull(readAll().roleChoice);
    },
    /** @param {string | null} roleId */
    setRoleChoice(roleId) {
      writeMerged({ roleChoice: roleId ?? null });
    },
    getSttEngine() {
      return asStringOrNull(readAll().sttEngine);
    },
    /** @param {string | null} engine */
    setSttEngine(engine, { strict = false } = {}) {
      const patch = { sttEngine: engine ?? null };
      if (strict) writeMergedStrict(patch);
      else writeMerged(patch);
    },

    getStreamOcrEnabled() {
      return readAll().streamOcrEnabled !== false;
    },

    setStreamOcrEnabled(enabled) {
      writeMergedStrict({ streamOcrEnabled: enabled });
    },
    getDirectAudioSettings() {
      const all = readAll();
      return { stream: all.streamDirectAudioEnabled === true, discord: all.discordDirectAudioEnabled === true };
    },
    setDirectAudioEnabled(experience, enabled) {
      if ((experience !== "stream" && experience !== "discord") || typeof enabled !== "boolean") {
        throw new TypeError("invalid direct audio preference");
      }
      const key = experience === "stream" ? "streamDirectAudioEnabled" : "discordDirectAudioEnabled";
      return writePreference({ [key]: enabled });
    },
    getWindowAudioSettings() {
      const all = readAll();
      return { stream: all.streamWindowAudioEnabled === true, discord: all.discordWindowAudioEnabled === true };
    },
    setWindowAudioEnabled(experience, enabled) {
      if ((experience !== "stream" && experience !== "discord") || typeof enabled !== "boolean") {
        throw new TypeError("invalid window audio preference");
      }
      const key = experience === "stream" ? "streamWindowAudioEnabled" : "discordWindowAudioEnabled";
      return writePreference({ [key]: enabled });
    },
    getTtsEngine() {
      return asStringOrNull(readAll().ttsEngine);
    },
    /** @param {string | null} engine */
    setTtsEngine(engine) {
      writeMerged({ ttsEngine: engine ?? null });
    },
    getSpeakStartMode() {
      return asStringOrNull(readAll().speakStartMode);
    },
    /** @param {string | null} mode */
    setSpeakStartMode(mode) {
      writeMerged({ speakStartMode: mode ?? null });
    },
    getCommentBusyPolicy() {
      return asStringOrNull(readAll().commentBusyPolicy);
    },
    /** @param {string | null} policy */
    setCommentBusyPolicy(policy) {
      writeMerged({ commentBusyPolicy: policy ?? null });
    },
    getCommentHold() {
      const all = readAll();
      const num = (/** @type {unknown} */ v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
      return { maxAgeSec: num(all.commentHoldMaxAgeSec), maxCount: num(all.commentHoldMaxCount) };
    },
    getBackchannelMinIntervalSec() {
      const v = readAll().backchannelMinIntervalSec;
      return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
    },
    getLatencyThresholds() {
      const all = readAll();
      const num = (/** @type {unknown} */ v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
      return { warnSec: num(all.latencyWarnSec), alertSec: num(all.latencyAlertSec) };
    },
    getContextCompaction() {
      const all = readAll();
      const finite = (/** @type {unknown} */ v) => typeof v === "number" && Number.isFinite(v);
      const quiet = all.compactQuietSec;
      const interval = all.compactMinIntervalMin;
      return {
        thresholdTokens: normalizeCompactThresholdTokens(all.compactThresholdTokens),
        quietSec: finite(quiet) && quiet >= 0 ? quiet : null,
        minIntervalMin: finite(interval) && interval >= 0 ? interval : null
      };
    },
    /** @param {number | null} tokens */
    setCompactThresholdTokens(tokens) {
      // 旧キー（割合）は undefined で書く = JSON から落ちる（量に置き換えたので残さない）。
      writeMerged({ compactThresholdTokens: normalizeCompactThresholdTokens(tokens), compactThresholdRatio: undefined });
    },
    getCodexFastMode() {
      const v = readAll().codexFastMode;
      return typeof v === "boolean" ? v : null;
    },
    /** @param {boolean} enabled */
    setCodexFastMode(enabled) {
      writeMerged({ codexFastMode: enabled === true });
    },
    // Discord モード Domain D: Discord の準備（サーバー・ボイスチャンネル・文字起こしの方式）。配信の選択とは別のキー。
    getDiscordPrep() {
      const all = readAll();
      return {
        guildId: asStringOrNull(all.discordGuildId),
        channelId: asStringOrNull(all.discordChannelId),
        sttEngine: asStringOrNull(all.discordSttEngine)
      };
    },
    /** @param {{ guildId?: string | null; channelId?: string | null; sttEngine?: string | null }} patch */
    setDiscordPrep(patch) {
      const p = patch && typeof patch === "object" ? patch : {};
      /** @type {Record<string, string | null>} */
      const out = {};
      if (p.guildId !== undefined) out.discordGuildId = p.guildId ?? null;
      if (p.channelId !== undefined) out.discordChannelId = p.channelId ?? null;
      if (p.sttEngine !== undefined) out.discordSttEngine = p.sttEngine ?? null;
      if (Object.keys(out).length > 0) writeMerged(out);
    },
    // Discord モード Domain G: Discord の場の見る窓（目）。配信の見る窓（visionTarget）とは別のキー。
    getDiscordVisionTarget() {
      return normalizeWindowTitle(readAll().discordVisionTarget);
    },
    /** @param {string | null} title */
    setDiscordVisionTarget(title, processName = null) {
      writeMerged({ discordVisionTarget: normalizeWindowTitle(title), discordVisionProcess: title ? processName : null });
    },
    getDiscordChatChannel() {
      const channel = readAll().discordChatChannel;
      return channel && typeof channel.guildId === "string" && typeof channel.channelId === "string"
        ? { guildId: channel.guildId, channelId: channel.channelId }
        : null;
    },
    /** @param {{ guildId: string; channelId: string } | null} channel */
    setDiscordChatChannel(channel) {
      return writeMergedStrict({ discordChatChannel: channel });
    },
    getLocalStt() {
      const all = readAll();
      return normalizeLocalSttSettings({
        threads: all.localSttThreads,
        preRollMs: all.localSttPreRollMs,
        silencePadMs: all.localSttSilencePadMs,
        hotwords: all.localSttHotwords,
        hotwordsScore: all.localSttHotwordsScore,
        coughMaxChars: all.localSttCoughMaxChars,
        coughSpeechThreshold: all.localSttCoughSpeechThreshold
      });
    },
    getConversationInstructionOverrides() {
      return { ...readConversationInstructionOverrides() };
    },
    /** @param {string} brainId */
    getConversationInstruction(brainId) {
      if (!CONVERSATION_INSTRUCTION_BRAIN_IDS.includes(brainId)) return null;
      return readConversationInstructionOverrides()[brainId] ?? null;
    },
    /** @param {string} brainId */
    getConversationInstructionProfile(brainId) {
      return resolveConversationInstructionProfile(brainId, readConversationInstructionOverrides());
    },
    /** @param {string} brainId @param {string} instruction */
    setConversationInstruction(brainId, instruction) {
      if (!CONVERSATION_INSTRUCTION_BRAIN_IDS.includes(brainId)) {
        throw new TypeError("invalid conversation instruction brain id");
      }
      if (typeof instruction !== "string" || instruction.trim().length === 0) {
        throw new TypeError("conversation instruction must be a non-empty string");
      }
      const overrides = readConversationInstructionOverrides();
      overrides[brainId] = instruction;
      return writeConversationInstructionOverrides(overrides);
    },
    /** @param {string} brainId */
    resetConversationInstruction(brainId) {
      if (!CONVERSATION_INSTRUCTION_BRAIN_IDS.includes(brainId)) {
        throw new TypeError("invalid conversation instruction brain id");
      }
      const overrides = readConversationInstructionOverrides();
      delete overrides[brainId];
      return writeConversationInstructionOverrides(overrides);
    }
  };
}
