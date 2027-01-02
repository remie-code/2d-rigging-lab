// @ts-check
/**
 * ui: 操縦席エントリの骨組み（App コンポーネント + mount）。
 *
 * 操縦席の作り直し（cockpit-glance-redesign.md・配信中に横目で見る画面）の結線:
 *  - 上の細い帯（header.mjs TopBar）: 名前・頭のモデル名・状態のピル・異常時だけの警告・残量ゲージ 2 本・KILL
 *    （KILL 中は帯を赤くし復帰ボタン。POST /api/kill は App が持つ）。
 *  - 会話タイムライン（conversation.mjs・左 約 6 割・主役）とコメント（comments.mjs・右 約 3.5 割）。材料は
 *    view-logic/glance-timeline.mjs の状態（glance）で、SSE ごとに glanceAfterSseEvent を通す。配信前（場が閉じて
 *    いる間）は会話の場所の中央に「配信を始める」と「準備・設定」（配信の組み直し Domain D）。
 *  - 「配信を終える」は下の帯の歯車の左（場が開いている間だけ・2 回押し）。始める / 終えるは POST /api/stream/start・stop。
 *  - 下の細い帯（bottom-bar.mjs）: 運転設定の表示・遅延の凡例 8 つ・歯車「準備・設定」。
 *  - 準備・設定（settings-drawer.mjs のダイアログ）: 配信の組み直し Domain E で「配信の準備 / ロール / 運転 / 記憶 / ログ」
 *    の 5 タブ。運転は control-bar.mjs DrivePanel（自発・かぶり・手動の発火）、ログは今の観測フィード feed.mjs + 旧ヘッダの
 *    一目の健康。初回の自動展開はやめた（§7・§9.2）。
 *  - 上の帯の名前はロールの名前（snapshot の role。無い古いサーバは brain.identity）。
 *  - Discord モード Domain G（discord-mode.md §9・scope §21）: 体験は場を開くときに選ぶ。場が閉じている間、メイン画面の「配信を
 *    始める」の横に「Discord の VC に入る」（POST /api/stream/start { experience: "discord" }・Discord の入口があるときだけ）。
 *    Discord の場の間は、下の帯の同じ置き場が「VC から抜ける」（2 回押し）、上の帯に接続の状態、会話の you の行は Discord の
 *    名前、YouTube まわり（コメントの列）は出さない。準備・設定に「Discord の準備」のタブ（settings-drawer.mjs）。
 *  - Discord モード Domain K（discord-mode.md §13.4）: Discord の場の間、右の領域（配信のコメントの列の置き場）に Discord の操作
 *    パネル（discord-panel.mjs・接続 / しゃべり方 / 見る窓）。下の帯の同じ置き場の 2 回押しは「通話を終える」（場を閉じる道のまま）。
 *    配信の場は今のままコメントの列。左の「会話」は変えない。
 *
 * SSE 購読: SSE_EVENT_NAMES。
 * 観測フィード（ログのタブ）は rows.mjs の feedAfterSseEvent、会話とコメントは glanceAfterSseEvent、非タイムライン効果
 * （state 適用・discarded と上の帯の咳の札・soul・fire-note・usage・chatStatus・quota・warnings）は applyNonFeedSseEvent。
 * 初期化: GET /api/state → 履歴復元（フィードと会話・推論の範囲と遅延は復元しない）→ applyState → SSE 購読。
 * Discord モード Domain M: 会話の欄は SSE state の stream で新しい場が開いたと知り（glanceAfterSseEvent の "state"）、前の場の
 * 判定の札と推論の範囲を捨てる（seq は場ごとに 0 から）。初期化では snapshot の stream を glanceFromHistory に渡して覚えさせる。
 *
 * 鉄の設計規律: export function/const のみ・**トップレベル副作用ゼロ**（document/EventSource/window に
 * トップレベルで触れない）。mount(rootElement, options) を呼ぶのは cockpit.html の inline module だけ。
 * EventSource/fetch/Date.now は options で注入可能（既定は globalThis 参照＝Node からの import が安全に通る）。
 */

import { html, render, useState, useEffect, useRef, useCallback } from "../vendor/htm.preact.standalone.mjs";
import { TopBar, HealthLine, cockpitDocumentTitle, identityDisplayName, NEUTRAL_COCKPIT_TITLE } from "./header.mjs";
import { createSettingsNotifications, SettingsNotifications } from "./settings/notifications.mjs";
import { Feed } from "./feed.mjs";
import { DrivePanel } from "./control-bar.mjs";
import { ConversationPanel } from "./conversation.mjs";
import { CommentsPanel } from "./comments.mjs";
import { BottomBar } from "./bottom-bar.mjs";
import { CockpitSettingsModal } from "./settings-drawer.mjs";
import { injectStyles } from "./styles.mjs";
import { emptyFeed, feedFromHistory, feedAfterSseEvent } from "./rows.mjs";
import { formatHms, computeUptimeMs } from "../view-logic/format-time.mjs";
import { earsStatusView, mergeHealth, brainLabel } from "../view-logic/health.mjs";
import { chatDisplayState, chatDisplayFromSseStatus } from "../view-logic/status.mjs";
import { fireNoteFromSseFire, killPostErrorText, killRequestErrorText } from "../view-logic/control.mjs";
import { usageNoteText } from "../view-logic/usage.mjs";
import {
  emptyGlance,
  glanceFromHistory,
  glanceAfterSseEvent,
  conversationRowsView,
  commentRowsView
} from "../view-logic/glance-timeline.mjs";
import { latencyBarView, isPreStream, streamStartView, DEFAULT_LATENCY_THRESHOLDS } from "../view-logic/glance-meters.mjs";
import { discordAvailable, discordJoinView, isDiscordVenue } from "../view-logic/discord.mjs";
import { DiscordPanel } from "./discord-panel.mjs";
import { emptyCoughChip, coughChipAfterDiscard } from "../view-logic/cough-chip.mjs";

/**
 * 購読する SSE イベントの全リスト。
 * **このリストが移植漏れゼロの機械的な固定点**（fixture が本数と名前を固定する）。
 */
export const SSE_EVENT_NAMES = [
  "state", //          snapshot の適用
  "vad", //            speaking 行の出現/消滅（ログ）
  "transcript", //     転写行（ログ）・会話（you/soul）・コメント（viewer）
  "discard", //        カウンタ + ゴースト行（ログ）
  "diagnostic", //     bargeIn 分流 + ゴースト行（ログ）
  "soul", //           soul 状態（状態のピル・手動の発火の disable）
  "fire", //           受理マーカー行（ログ）+ fire-note + きっかけ（cause）を fireId で覚える
  "visionCaptured", // 視覚マーカー行（ログ）
  "visualIntuition", // 直感の起点・保留・思考と結果（ログのみ）
  "voiceIntuition", // 声の印・一言・思考と結果（ログのみ）
  "longTermIntuition", // 日記との照合・受領・検索・発声（ログのみ）
  "usage", //          usage 表示（ログ）
  "selfFire", //       自発マーカー行 / ゴースト行（ログ）・判定の札 / 相槌の間隔の薄い行（会話）
  "chatStatus", //     chat 表示状態（設定）
  "chatDiagnostic", // 取得死分類のゴースト行（ログ）・弾いたコメント（コメント）
  "fireAsk", //        推論に使った範囲（最新の 1 回分・会話）
  "latency", //        遅延の棒（1 返事 1 回・会話）
  "quota", //          残量ゲージ（上の帯）
  "warnings" //        警告（上の帯・一覧ごと）
];

/** health 状態の初期値（現 cockpit.html の初期表示 "unknown"（:158-159）と同値）。 */
export function initialHealth() {
  return {
    whisper: { status: "unknown", reason: null },
    ffmpeg: { status: "unknown", reason: null }
  };
}

/**
 * state スナップショット（GET /api/state / SSE state）から Domain C 向けの設定系現況を
 * 取り出す（applyChannel/applyVisionTarget/applySelfFire/applyAudioDevice/applyChat の
 * 入力になる生値・:279-283）。表示導出は view-logic（status.mjs 等）で Domain C が行う。
 * @param {any} s
 */
export function settingsFromSnapshot(s) {
  return {
    channel: (s && s.channel) ?? null,
    visionTarget: (s && s.visionTarget) ?? null,
    windowCapture: s?.windowCapture ?? null,
    windowCaptureRevision: s?.windowCaptureRevision ?? null,
    visionHistory: (s && s.visionHistory) ?? null,
    visualIntuition: s?.visualIntuition ?? null,
    visualIntuitionRevision: s?.visualIntuitionRevision ?? null,
    voiceIntuition: s?.voiceIntuition ?? null,
    voiceIntuitionStatus: s?.voiceIntuitionStatus ?? null,
    voiceIntuitionRevision: s?.voiceIntuitionRevision ?? null,
    screenGaze: s?.screenGaze ?? null,
    screenGazeRevision: s?.screenGazeRevision ?? null,
    longTermIntuition: s?.longTermIntuition ?? null,
    longTermIntuitionStatus: s?.longTermIntuitionStatus ?? null,
    longTermIntuitionRevision: s?.longTermIntuitionRevision ?? null,
    selfFire: (s && s.selfFire) ?? null,
    verbosity: (s && s.verbosity) ?? null,
    // 話し始めの方式（"classic" | "speak-now"・scheduler 未生成なら null・verbosity と同型・speak-now 合意 §5）。
    speakStart: (s && s.speakStart) ?? null,
    // 忙しい間に届いたコメントの扱い（"hold" | "drop"・scheduler 未生成なら null・コメント反応の合意 §2）。
    commentBusy: (s && s.commentBusy) ?? null,
    // 「朗読と合いの手」: barge-in トグルの現況（gate 未生成 = orchestrator.interrupt 未対応なら null・
    // selfFire と同型）。
    bargeIn: (s && s.bargeIn) ?? null,
    audioDevice: (s && s.audioDevice) ?? null,
    chat: (s && s.chat) ?? null,
    // S8「キルスイッチ」: サーバの killed 正本はサーバ側で常に boolean（既定 false）なので、他の設定系
    // 現況（null = orchestrator 未注入で「使えない」）とは異なり既定 false に畳む（selfFire/verbosity 等の
    // null 許容パターンとは意図的に非対称）。
    killed: (s && typeof s.killed === "boolean") ? s.killed : false,
    // 多頭化 Domain C: 頭脳の現況（{brain, credentialHealth}）。audioDevice/channel と同型の null 許容
    // （brainStatus 未注入なら null）。
    brain: (s && s.brain) ?? null,
    // 配信の組み直し Domain A: ロールの現況（{ id, displayName, brain, body, roles }）。brain と同型の null 許容
    // （roleStatus 未注入なら null）。
    role: (s && s.role) ?? null,
    // 配信の組み直し Domain A: 起動時の知らせ（ロールへの引っ越しの結果の行・ログのタブに出す）。無ければ空。
    notices: s && Array.isArray(s.notices) ? s.notices.filter((/** @type {unknown} */ line) => typeof line === "string") : [],
    // 配信間記憶: 記憶の現況（{lastRecordAtMs, recording}）。brain と同型の null 許容
    // （memoryStatus 未注入なら null）。
    memory: (s && s.memory) ?? null,
    // 圧縮の目安（{ thresholdTokens }・設定「頭脳・会話」タブの圧縮を始める大きさ）。memory と同型の null 許容
    // （contextCompactionStatus 未注入なら null）。
    compaction: (s && s.compaction) ?? null,
    streamPrep: (s && s.streamPrep) ?? null,
    streamPrepRevision: (s && s.streamPrepRevision) ?? null,
    directAudioSupported: typeof s?.directAudioSupported === "boolean" ? s.directAudioSupported : null,
    // ①の Codex の頭の fast（{ enabled, applicable, supported }・設定「頭脳・会話」タブ）。compaction と同型の
    // null 許容（codexFastStatus 未注入なら null）。
    codexFast: (s && s.codexFast) ?? null,
    // 配信の組み直し Domain D: 場の状態（{ phase, error, openedAtMs }・メイン画面の「配信を始める / 終える」と、場が開いている
    // 間のマイク・文字起こしの固定）。無い古いサーバは null（画面は耳の状態から読む）。
    stream: (s && s.stream) ?? null
  };
}

/**
 * 準備設定 POST と SSE に共通の版を見て、準備設定と音声入力の対応可否を更新する。
 * @param {ReturnType<typeof settingsFromSnapshot>} current
 * @param {{ streamPrep?: any; streamPrepRevision?: number | null; directAudioSupported?: boolean | null;
 *   visualIntuition?: any; visualIntuitionRevision?: number | null;
 *   voiceIntuition?: any; voiceIntuitionStatus?: any; voiceIntuitionRevision?: number | null;
 *   screenGaze?: any; screenGazeRevision?: number | null;
 *   longTermIntuition?: any; longTermIntuitionStatus?: any; longTermIntuitionRevision?: number | null }} incoming
 */
export function mergeStreamPrepSnapshot(current, incoming) {
  // 直感・視線・音声と OCR の版は独立。個別の保存応答で他の設定を巻き戻さない。
  if (incoming.visualIntuition && (incoming.visualIntuitionRevision ?? -1) >= (current.visualIntuitionRevision ?? -1)) {
    current = {
      ...current,
      visualIntuition: incoming.visualIntuition,
      visualIntuitionRevision: incoming.visualIntuitionRevision ?? null
    };
  }
  // 保存応答は状態を持たないため、届いているときだけ状態も更新する。
  if (incoming.voiceIntuition && (incoming.voiceIntuitionRevision ?? -1) >= (current.voiceIntuitionRevision ?? -1)) {
    current = {
      ...current,
      voiceIntuition: incoming.voiceIntuition,
      voiceIntuitionStatus: incoming.voiceIntuitionStatus ?? current.voiceIntuitionStatus,
      voiceIntuitionRevision: incoming.voiceIntuitionRevision ?? null
    };
  }
  if (incoming.screenGaze && (incoming.screenGazeRevision ?? -1) >= (current.screenGazeRevision ?? -1)) {
    current = {
      ...current,
      screenGaze: incoming.screenGaze,
      screenGazeRevision: incoming.screenGazeRevision ?? null
    };
  }
  // 長期的直観は設定と稼働状態で同じ版を使う。保存中に準備が終わる場合もある。
  if (incoming.longTermIntuition && (incoming.longTermIntuitionRevision ?? -1) >= (current.longTermIntuitionRevision ?? -1)) {
    current = {
      ...current,
      longTermIntuition: incoming.longTermIntuition,
      longTermIntuitionStatus: incoming.longTermIntuitionStatus ?? null,
      longTermIntuitionRevision: incoming.longTermIntuitionRevision ?? null
    };
  }
  if (!incoming.streamPrep || (incoming.streamPrepRevision ?? -1) < (current.streamPrepRevision ?? -1)) return current;
  return {
    ...current,
    streamPrep: incoming.streamPrep,
    streamPrepRevision: incoming.streamPrepRevision ?? null,
    directAudioSupported: typeof incoming.directAudioSupported === "boolean" ? incoming.directAudioSupported : null
  };
}

/**
 * 専用の版がある項目は POST と SSE の到着順に関係なく最新の組を使う。
 * @param {ReturnType<typeof settingsFromSnapshot>} previous
 * @param {ReturnType<typeof settingsFromSnapshot>} next
 */
export function mergeSettingsSnapshot(previous, next) {
  const capture = (next.windowCaptureRevision ?? -1) < (previous.windowCaptureRevision ?? -1) ? previous : next;
  return mergeStreamPrepSnapshot({
    ...next,
    visionTarget: capture.visionTarget,
    windowCapture: capture.windowCapture,
    windowCaptureRevision: capture.windowCaptureRevision,
    visualIntuition: previous.visualIntuition,
    visualIntuitionRevision: previous.visualIntuitionRevision,
    voiceIntuition: previous.voiceIntuition,
    voiceIntuitionStatus: previous.voiceIntuitionStatus,
    voiceIntuitionRevision: previous.voiceIntuitionRevision,
    screenGaze: previous.screenGaze,
    screenGazeRevision: previous.screenGazeRevision,
    longTermIntuition: previous.longTermIntuition,
    longTermIntuitionStatus: previous.longTermIntuitionStatus,
    longTermIntuitionRevision: previous.longTermIntuitionRevision,
    streamPrep: previous.streamPrep,
    streamPrepRevision: previous.streamPrepRevision,
    directAudioSupported: previous.directAudioSupported
  }, next);
}

/**
 * Discord の場まわりの snapshot の値（Discord モード Domain G）。settingsFromSnapshot（設定系現況の正本・項目の並びはテストが固定）
 * とは別に取り出す。discordAvailable = この操縦席に Discord の入口があるか（snapshot の discord = { available: true }）、
 * speakStartFixed = 話し始めがその場で固定か（Discord の場で true・配信は false・scheduler 未生成 / 古いサーバは null）。
 * @param {any} s
 * @returns {{ discordAvailable: boolean; speakStartFixed: boolean | null }}
 */
export function venueExtrasFromSnapshot(s) {
  return {
    discordAvailable: discordAvailable(s && s.discord),
    speakStartFixed: s && typeof s.speakStartFixed === "boolean" ? s.speakStartFixed : null
  };
}

/**
 * 上の帯・題に出す名前の元（配信の組み直し Domain E: ロールの名前）。snapshot の role（{ id, displayName }）があればそれ、
 * 無い古いサーバは brain.identity。形の確かめは header.mjs の identityDisplayName が行う（形が違えば中立の題）。
 * @param {any} settings  settingsFromSnapshot の値。
 * @returns {{ id: unknown; displayName: unknown } | null}
 */
export function roleIdentityOf(settings) {
  const role = settings && settings.role;
  if (role && typeof role === "object" && typeof role.id === "string") return { id: role.id, displayName: role.displayName };
  return settings && settings.brain ? settings.brain.identity ?? null : null;
}

/**
 * 起動時の知らせ（配信の組み直し Domain A: ロールへの引っ越しの結果）をログのタブの上に出す（hooks 非使用）。
 * 引っ越しが起きた起動だけサーバが行を渡す（無ければ何も描かない）。
 * @param {{ notices?: ReadonlyArray<string> }} props
 */
export function StartupNotices({ notices }) {
  const lines = Array.isArray(notices) ? notices : [];
  if (lines.length === 0) return null;
  return html`
    <div class="startup-notices" role="note" aria-label="起動時の知らせ">
      ${lines.map((line, i) => html`<p key=${i} class="startup-notice">${line}</p>`)}
    </div>
  `;
}

/**
 * 操縦席 App（上の帯 + 会話 + コメント + 下の帯 + 準備・設定の結線）。
 * @param {{ eventSourceImpl?: any; fetchImpl?: any; nowImpl?: () => number }} props
 */
export function App(props) {
  const now = props.nowImpl || Date.now;

  // ── 観測フィード（rows.mjs の feed 状態・ログのタブ） ──
  const [notifications] = useState(() => createSettingsNotifications());
  const [feed, setFeed] = useState(emptyFeed);
  // ── 会話とコメント（view-logic/glance-timeline.mjs の状態・メイン画面） ──
  const [glance, setGlance] = useState(emptyGlance);
  // ── 上の帯の計器（snapshot + SSE quota / warnings）と遅延のしきい値（snapshot） ──
  const [quota, setQuota] = useState(/** @type {any} */ (null));
  const [neutral, setNeutral] = useState(/** @type {any} */ (null));
  const [warnings, setWarnings] = useState(/** @type {any[]} */ ([]));
  const [latencyThresholds, setLatencyThresholds] = useState(/** @type {any} */ (DEFAULT_LATENCY_THRESHOLDS));
  const [killError, setKillError] = useState("");
  // 頭の会話の圧縮の最中か（snapshot の compacting・状態のピルの「圧縮中」。開き直しても snapshot で戻る）。
  const [compacting, setCompacting] = useState(false);
  // ── ヘッダ/計器（applyState :265-284 が更新する層） ──
  const [ears, setEars] = useState("stopped");
  const [health, setHealth] = useState(initialHealth);
  // 操縦席の文字起こし選択: 方式と状態（ヘッダの `stt:`・設定の選択肢の復元）と Start 時のマイク名（ヘッダの `mic:`）。
  const [stt, setStt] = useState(/** @type {any} */ (null));
  // 声の方式と状態（設定の選択肢の復元・ログのタブの健康 1 行の `tts:`・声の差し替え Wave 3）。
  const [tts, setTts] = useState(/** @type {any} */ (null));
  const [device, setDevice] = useState(/** @type {string | null} */ (null));
  const [discarded, setDiscarded] = useState(/** @type {number | string} */ (0));
  // 咳払いの落とし 段階 2（Domain B）: 上の帯の「咳 ×N」の札（SSE discard の reason "cough" だけを数える・client だけの状態）。
  // 消すのは nowTick との比較（view-logic/cough-chip.mjs の coughChipView）で、setTimeout は使わない。保存も送り返しもしない。
  const [coughChip, setCoughChip] = useState(emptyCoughChip);
  const [uptime, setUptime] = useState(() => ({ baseMs: 0, anchorMs: now() }));
  const [nowTick, setNowTick] = useState(() => now());
  const [usageNote, setUsageNote] = useState("");
  // ── 運転タブ/準備・設定へ渡す状態 ──
  const [soul, setSoul] = useState("idle"); //            SSE soul + Fire 応答（applySoulState :434-441 の入力）
  const [fireNote, setFireNote] = useState(""); //        SSE fire accepted:false + Fire 応答（setFireNote :442-444）
  const [chatDisplay, setChatDisplay] = useState(/** @type {string | null} */ (null)); // renderChatStatus 入力（:294-306）
  const [settings, setSettings] = useState(() => settingsFromSnapshot(null));
  const [streamPrepSaving, setStreamPrepSaving] = useState(false);
  const streamPrepSavingRef = useRef(false);
  // Discord モード Domain G: Discord の入口の有無と、話し始めの固定（venueExtrasFromSnapshot）。
  const [extras, setExtras] = useState(() => venueExtrasFromSnapshot(null));
  // 準備・設定の開閉（歯車・配信前の「準備・設定を開く」。初回の自動展開はしない・§7・§9.2）。
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsCloseRequestRef = useRef(/** @type {() => void} */ (() => setSettingsOpen(false)));
  // 配信の組み直し Domain D: 「配信を始める」の要求そのものの失敗（通信の失敗・409。始められなかった理由はサーバの
  // stream.error が持つ）と、「配信を終える」の 2 回押しの 1 回目（armed・数秒で戻す）。
  const [streamRequestError, setStreamRequestError] = useState("");
  const [endArmed, setEndArmed] = useState(false);
  const endArmTimerRef = useRef(/** @type {any} */ (null));

  // applyState 相当（:265-284）。ハンドラと初期化の両方から呼ぶため ref で固定。
  const applyStateRef = useRef(/** @type {(s: any) => void} */ (() => {}));
  applyStateRef.current = (s) => {
    if (!s) return;
    setEars(s.ears);
    setHealth((prev) => mergeHealth(prev, s.health));
    if (s.stt) setStt(s.stt); //                                  欠落は前値保持（health と同じ流儀）
    if (s.tts) setTts(s.tts); //                                  同上（声の方式と状態）
    setDevice(typeof s.device === "string" ? s.device : null);
    setDiscarded(s.discarded);
    setUptime({ baseMs: s.uptimeMs || 0, anchorMs: now() }); // :276-277 再同期
    setNowTick(now()); //                                        :278 renderUptime 即時反映
    setChatDisplay(chatDisplayState(s.chat)); //                 applyChat :307-315 の表示部
    const nextSettings = settingsFromSnapshot(s);
    setSettings((previous) => mergeSettingsSnapshot(previous, nextSettings));
    setExtras(venueExtrasFromSnapshot(s)); //                    Discord の入口の有無・話し始めの固定（Discord モード Domain G）
    // 操縦席の作り直し 1 回目のキー（無い古いサーバでは前値のまま）。
    if ("quota" in s) setQuota(s.quota ?? null);
    if (Array.isArray(s.warnings)) setWarnings(s.warnings);
    if (s.latencyThresholds && typeof s.latencyThresholds === "object") setLatencyThresholds(s.latencyThresholds);
    // 圧縮の最中か（無い古いサーバでは前値のまま・true のときだけ圧縮中）。
    if ("compacting" in s) setCompacting(s.compacting === true);
  };

  // SSE の非タイムライン効果（タイムライン行は feedAfterSseEvent が単一経路で担う）。
  const applyNonFeedSseEvent = (eventName, d, nowMs) => {
    switch (eventName) {
      case "state": //   :816
        // POST の応答が遅れても、受理表示は最新の SSE から巻き戻さない。
        setNeutral(d?.neutral ?? null);
        applyStateRef.current(d);
        return;
      case "discard": // :825-829 カウンタ（ゴースト行は feed 側）+ reason "cough" は上の帯の札（期限切れなら ×1 から）
        setDiscarded(d && d.discarded);
        if (d && d.reason === "cough") setCoughChip((c) => coughChipAfterDiscard(c, d, nowMs));
        return;
      case "soul": //    :857-859（applySoulState は運転バー = Domain C の描画へ）
        setSoul(d && d.state);
        return;
      case "fire": //    :860-864 受理はノートをクリア・非受理は reason 表示（文言は view-logic）
        setFireNote(fireNoteFromSseFire(d));
        return;
      case "usage": //   :868 applyUsage :547-554（表示文字列は view-logic）
        setUsageNote(usageNoteText(d));
        return;
      case "chatStatus": // :880-885 renderChatStatus と同じ単一経路の入力へ（正規化は view-logic に片寄せ）
        setChatDisplay(chatDisplayFromSseStatus(d));
        return;
      case "quota": //   値が変わったとき（{ codex, elevenlabs }）
        setQuota(d ?? null);
        return;
      case "warnings": // 一覧が変わったとき（一覧ごと）
        setWarnings(d && Array.isArray(d.warnings) ? d.warnings : []);
        return;
      default:
        return; // それ以外は feed / glance のみ。
    }
  };

  // ── 初期化 + SSE 購読（init :899-909 と同順: /api/state → 履歴復元 → applyState → subscribe） ──
  useEffect(() => {
    let cancelled = false;
    /** @type {{ close: () => void } | null} */
    let es = null;
    const fetchImpl = props.fetchImpl || globalThis.fetch;
    const subscribe = () => {
      const ES = props.eventSourceImpl || globalThis.EventSource;
      const source = new ES("/api/events");
      source.onerror = () => { if (!cancelled) setNeutral(null); };
      for (const name of SSE_EVENT_NAMES) {
        source.addEventListener(name, (/** @type {{ data: string }} */ ev) => {
          if (cancelled) return;
          const d = JSON.parse(ev.data);
          const nowMs = now();
          // 通知はログにも残る。リセット失敗は POST 側で通知する。
          if (name === "diagnostic" && d?.type === "shortTermMemory" && d.kind === "failed") {
            const operation = d.phase === "checkpoint" ? "memoryCheckpoint" :
              d.phase === "final" ? "memoryFinal" : "memoryRestore";
            notifications.report({ operation, atMs: nowMs });
          } else if (name !== "chatDiagnostic" || !notifications.reportChatDiagnostic(d)) {
            setFeed((f) => feedAfterSseEvent(f, name, d, nowMs));
          }
          setGlance((g) => glanceAfterSseEvent(g, name, d, nowMs));
          applyNonFeedSseEvent(name, d, nowMs);
        });
      }
      return source;
    };
    fetchImpl("/api/state")
      .then((/** @type {any} */ r) => r.json())
      .then((/** @type {any} */ s) => {
        if (cancelled) return;
        setFeed(feedFromHistory(s.transcripts || [], now())); // 履歴復元（latency 無し・:902）
        // 会話とコメント（範囲・遅延は復元しない）。場の状態も覚える（このあとの SSE state で新しい場が開いたと分かるように・Domain M）。
        setGlance(glanceFromHistory(s.transcripts || [], now(), s.stream));
        setNeutral(s.neutral ?? null);
        applyStateRef.current(s);
      })
      .catch(() => {
        /* 状態取得失敗でもページは開く（:904 踏襲）。 */
      })
      .then(() => {
        if (!cancelled) es = subscribe();
      });
    return () => {
      cancelled = true;
      if (es) es.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── uptime: listening 中 1s 刻み（setInterval :262 相当・cleanup 付き） ──
  useEffect(() => {
    const t = setInterval(() => setNowTick(now()), 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // POST 応答（snapshot）の適用を Domain C コンポーネントと共有する安定コールバック
  // （applyStateRef は ref なので参照は常に最新・関数自体は不変 = 子の無駄な再 render を作らない）。
  const applySnapshot = useCallback((/** @type {any} */ s) => applyStateRef.current(s), []);

  /** @param {() => Promise<{ ok: boolean; status?: number; j: any }>} request */
  const saveStreamPrep = async (request) => {
    if (streamPrepSavingRef.current) throw new Error("準備設定を保存中");
    streamPrepSavingRef.current = true;
    setStreamPrepSaving(true);
    try {
      const res = await request();
      if (!res.ok) throw Object.assign(new Error(res.j?.error), { status: res.status });
      setSettings((current) => mergeStreamPrepSnapshot(current, res.j));
    } finally {
      streamPrepSavingRef.current = false;
      setStreamPrepSaving(false);
    }
  };

  // The HTML starts with a neutral title. Once current server state arrives,
  // reflect only the additive public identity view; malformed/missing data
  // deliberately returns to the neutral title instead of retaining stale text.
  // 配信の組み直し Domain E: 上の帯・題の名前はロールの名前（snapshot の role の id と見せる名前）。role を持たない古い
  // サーバは今までどおり brain.identity。
  const currentIdentity = roleIdentityOf(settings);
  const documentTitle = cockpitDocumentTitle(currentIdentity);
  useEffect(() => {
    const doc = globalThis.document;
    if (!doc || typeof doc !== "object") return;
    doc.title = documentTitle;
  }, [documentTitle]);

  /**
   * KILL / 復帰（上の帯の小さなボタン・明示 boolean を送る。トグルではない）。成功は snapshot 全体の応答を適用する。
   * @param {boolean} nextKilled
   */
  const setKilled = (nextKilled) => {
    const doFetch = props.fetchImpl || globalThis.fetch;
    setKillError("");
    doFetch("/api/kill", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ killed: nextKilled })
    })
      .then((/** @type {any} */ r) => r.json().then((/** @type {any} */ j) => ({ ok: r.ok, status: r.status, j })))
      .then((/** @type {any} */ res) => {
        const err = killPostErrorText(res);
        if (err != null) {
          setKillError(err);
          return;
        }
        applySnapshot(res.j);
      })
      .catch((/** @type {unknown} */ e) => setKillError(killRequestErrorText(e)));
  };

  /**
   * 「配信を始める」（メイン画面の中央・配信の組み直し Domain D）。マイク・文字起こし・声は前回の選択（サーバの記憶）で
   * 始める（選び直すのは準備・設定）。成功も失敗も応答の snapshot を適用する（失敗の理由は stream.error に載る）。
   */
  const startStream = () => {
    if (streamPrepSavingRef.current) return;
    const doFetch = props.fetchImpl || globalThis.fetch;
    setStreamRequestError("");
    doFetch("/api/stream/start", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })
      .then((/** @type {any} */ r) => r.json().then((/** @type {any} */ j) => ({ ok: r.ok, status: r.status, j })))
      .then((/** @type {any} */ res) => {
        if (res.ok) {
          applySnapshot(res.j);
          return;
        }
        notifications.report({ operation: "streamStart", status: res.status, code: res.j?.code });
        if (res.j && res.j.state) applySnapshot(res.j.state);
        // 始めるの途中で失敗した理由はサーバの stream.error に残る。それ以外（409 など）はここで出す。
        if (!(res.j && res.j.state && res.j.state.stream && res.j.state.stream.error)) {
          setStreamRequestError((res.j && res.j.error) || "配信を始められない");
        }
      })
      .catch(() => {
        notifications.report({ operation: "streamStart", code: "request" });
        setStreamRequestError("配信を始められない");
      });
  };

  /**
   * 「Discord の VC に入る」（メイン画面の中央・Discord モード Domain G）。Discord の準備（サーバー・ボイスチャンネル・見る窓・
   * 文字起こしの方式）はサーバが保存した値で入る（選び直すのは準備・設定の「Discord の準備」）。入れなかった理由は stream.error。
   */
  const joinDiscord = () => {
    if (streamPrepSavingRef.current) return;
    const doFetch = props.fetchImpl || globalThis.fetch;
    setStreamRequestError("");
    doFetch("/api/stream/start", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ experience: "discord" }) })
      .then((/** @type {any} */ r) => r.json().then((/** @type {any} */ j) => ({ ok: r.ok, status: r.status, j })))
      .then((/** @type {any} */ res) => {
        if (res.ok) {
          applySnapshot(res.j);
          return;
        }
        notifications.report({ operation: "discordJoin", status: res.status, code: res.j?.code });
        if (res.j && res.j.state) applySnapshot(res.j.state);
        if (!(res.j && res.j.state && res.j.state.stream && res.j.state.stream.error)) {
          setStreamRequestError((res.j && res.j.error) || "Discord の VC に入れない");
        }
      })
      .catch(() => {
        notifications.report({ operation: "discordJoin", code: "request" });
        setStreamRequestError("Discord の VC に入れない");
      });
  };

  /** 「配信を終える」（下の帯・2 回押し）。1 回目は armed にするだけ（4 秒で戻す）、続けて押したら終える。 */
  const endStream = () => {
    if (endArmTimerRef.current) clearTimeout(endArmTimerRef.current);
    if (!endArmed) {
      setEndArmed(true);
      endArmTimerRef.current = setTimeout(() => setEndArmed(false), 4000);
      return;
    }
    setEndArmed(false);
    endArmTimerRef.current = null;
    const doFetch = props.fetchImpl || globalThis.fetch;
    doFetch("/api/stream/stop", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })
      .then((/** @type {any} */ r) => {
        if (!r.ok) {
          notifications.report({ operation: "streamStop", status: r.status });
          return;
        }
        return r.json().then((/** @type {any} */ j) => applySnapshot(j && j.state ? j.state : j));
      })
      .catch(() => {
        notifications.report({ operation: "streamStop", code: "request" });
      });
  };

  // 歯車・配信前の「準備・設定」（開いているときは閉じる要求 = 未保存の会話指示の確認を通す）。
  const toggleSettings = () => {
    if (settingsOpen) {
      settingsCloseRequestRef.current();
    } else {
      setSettingsOpen(true);
    }
  };

  const listening = earsStatusView(ears).listening;
  const uptimeText = formatHms(
    computeUptimeMs({ listening, baseMs: uptime.baseMs, anchorMs: uptime.anchorMs, nowMs: nowTick })
  );
  const soulName = identityDisplayName(currentIdentity);
  const discordVenue = isDiscordVenue(settings.stream);
  const convoRows = conversationRowsView(glance, {
    soulName: soulName === NEUTRAL_COCKPIT_TITLE ? "soul" : soulName,
    latencyView: (rec) => latencyBarView(rec, latencyThresholds),
    // Discord モード Domain G: Discord の場では you の行を Discord の名前で出す（配信は「配信者」のまま）。
    experience: settings.stream ? settings.stream.experience ?? null : null
  });
  const commentRows = commentRowsView(glance);
  const modelText = settings.brain && settings.brain.brain ? brainLabel(settings.brain) : "";
  const streamStart = streamStartView(settings.stream, streamRequestError);
  const discordJoin = discordJoinView(settings.stream, extras.discordAvailable);

  return html`
    <div class="cockpit">
      <${TopBar}
        identity=${currentIdentity}
        modelText=${modelText === "unknown" ? "" : modelText}
        soul=${soul}
        ears=${ears}
        compacting=${compacting}
        stream=${settings.stream}
        neutral=${neutral}
        warnings=${warnings}
        quota=${quota}
        coughChip=${coughChip}
        killed=${settings.killed}
        killError=${killError}
        nowMs=${nowTick}
        onKill=${() => setKilled(true)}
        onRevive=${() => setKilled(false)}
      />
      <main class=${"glance-main" + (discordVenue ? " discord" : "")}>
        <${ConversationPanel}
          rows=${convoRows}
          preStream=${isPreStream(ears, settings.stream)}
          start=${{ ...streamStart, startDisabled: streamStart.startDisabled || streamPrepSaving }}
          join=${{ ...discordJoin, disabled: discordJoin.disabled || streamPrepSaving }}
          onStartStream=${startStream}
          onJoinDiscord=${joinDiscord}
          onOpenSettings=${toggleSettings}
        />
        ${/* Discord モード Domain G: Discord の場の間は YouTube まわり（コメントの列）を出さない。Domain K: 同じ置き場に Discord の操作パネル。 */ ""}
        ${discordVenue
          ? html`<${DiscordPanel}
              stream=${settings.stream}
              soul=${soul}
              setSoul=${setSoul}
              fireNote=${fireNote}
              setFireNote=${setFireNote}
              selfFire=${settings.selfFire}
              visionHistory=${settings.visionHistory}
              bargeIn=${settings.bargeIn}
              applySnapshot=${applySnapshot}
              fetchImpl=${props.fetchImpl}
            />`
          : html`<${CommentsPanel} rows=${commentRows} />`}
        ${!settingsOpen && html`<${SettingsNotifications} notifications=${notifications}
          memoryOnly=${true} onDetails=${() => setSettingsOpen(true)} />`}
      </main>
      <${BottomBar} settings=${settings} settingsOpen=${settingsOpen} onOpenSettings=${toggleSettings}
        endArmed=${endArmed} onEndStream=${endStream} speakStartFixed=${extras.speakStartFixed} />
      ${/* ── 準備・設定（歯車で開閉・普段は畳む）。運転とログのタブの中身はここで組んで渡す。── */ ""}
      <${CockpitSettingsModal}
        open=${settingsOpen} notifications=${notifications}
        onClose=${() => setSettingsOpen(false)}
        settings=${settings}
        discordAvailable=${extras.discordAvailable}
        speakStartFixed=${extras.speakStartFixed}
        chatDisplay=${chatDisplay}
        applySnapshot=${applySnapshot}
        saveStreamPrep=${saveStreamPrep}
        streamPrepSaving=${streamPrepSaving}
        fetchImpl=${props.fetchImpl}
        closeRequestRef=${settingsCloseRequestRef}
        driveSlot=${html`
          <${DrivePanel} notifications=${notifications}
            soul=${soul}
            setSoul=${setSoul}
            fireNote=${fireNote}
            setFireNote=${setFireNote}
            selfFire=${settings.selfFire}
            bargeIn=${settings.bargeIn}
            stream=${settings.stream}
            applySnapshot=${applySnapshot}
            fetchImpl=${props.fetchImpl}
          />`}
        logSlot=${(/** @type {boolean} */ active, /** @type {(() => void) | null} */ onReturnFromDetails) => html`
          <${HealthLine} ears=${ears} health=${health} audioDevice=${settings.audioDevice} stt=${stt} tts=${tts} device=${device} />
          <${StartupNotices} notices=${settings.notices} />
          <${Feed} rows=${feed.rows} usageNote=${usageNote} discarded=${discarded} uptimeText=${uptimeText} active=${active} notifications=${notifications} onReturnFromDetails=${onReturnFromDetails} />`}
      />
    </div>
  `;
}

/**
 * 操縦席のマウント（cockpit.html の inline module = Domain D が呼ぶ唯一の入口）。
 * スタイル注入（冪等）→ App を render。
 * @param {HTMLElement} rootElement  マウント先（例: document.getElementById("app")）。
 * @param {{ eventSourceImpl?: any; fetchImpl?: any; nowImpl?: () => number }} [options]
 */
export function mount(rootElement, options = {}) {
  injectStyles(rootElement.ownerDocument);
  render(html`<${App} ...${options} />`, rootElement);
}
