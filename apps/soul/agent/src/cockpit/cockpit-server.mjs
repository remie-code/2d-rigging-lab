// @ts-check
/**
 * 魂のローカル Web コクピット・サーバ（S2.5 Domain A）— apps/soul/agent。
 *
 * 「エンジンが自分の顔を持つ」型のローカル操縦席（UX 定義 screens/soul-cockpit.md・Accepted）。
 * 魂プロセスが **127.0.0.1 限定**の小さな HTTP を立て、ユーザーはブラウザで開く。CLI を触らずに
 * マイクを選び・耳を起動し・喋ると転写がタイムラインに積もるのを見る。器（runtime-player）には
 * 一切作らない（憲章「器は魂を知らない」）。
 *
 *  HTTP の受付は http/cockpit-http-server.mjs、画面資産と SSE の配信は同じ http/ にある。
 *  このモジュールは、操作ハンドラと状態の読み出しを、場・ロール・器官・設定の各実装に結ぶ。
 *  場の状態と開閉順序は venue/lifecycle.mjs、遠隔閉場の再試行は venue/remote-close.mjs が所有する。
 *
 * ── ライブ更新は SSE（Server-Sent Events）を選ぶ【設計判断】────────────────────
 *  転送は server→client の一方向 push（転写・VAD・死活）だけで足り、制御は HTTP POST が担う。
 *  SSE（node:http の text/event-stream）は機械テストでも素の node:http クライアントで読める。
 *
 * ── 正本はプロセス側・UI は使い捨てのビュー ──────────────────────────────
 *  転写バッファ（正本）・死活・耳の状態はサーバが握る。**ブラウザのタブ（SSE 接続）が切れても
 *  魂（pipeline）は生き続ける**（SSE 切断は購読者集合から外すだけ）。開き直せば /api/state と
 *  SSE 接続時の初期 state で現状が復元される。魂を畳むのは close() だけ。
 *
 * ── バインドは 127.0.0.1 限定（外部露出の構造的防止）─────────────────────────
 *  listen は常に loopback。host option は loopback リテラルのみ許容し、非 loopback は throw
 *  （0.0.0.0 等でうっかり公開しない・blocking 基準 3）。認証は v0 なし（UX §4）。
 *
 * ── クリーンシャットダウン（S1/S2 教訓）───────────────────────────────────
 *  close() は冪等: 全 SSE 応答を end → pipeline.dispose() → http server close（closeAllConnections
 *  で生存接続を即断）。デバイス列挙の spawn タイマは unref。リークするタイマ/ハンドル/子プロセスを
 *  残さない（node:test が自然終了する型）。
 *
 * ── 操縦席の作り直し 1 回目: 画面へ届けるデータ（cockpit-glance-redesign.md §9）──────────────────
 *  画面そのものは 2 回目。ここでは画面が使うデータを SSE / snapshot まで届ける（既存の SSE と画面は壊さない）:
 *   - 発火番号ときっかけ: 発火ごとに `fire({ cause })` できっかけを渡し、orchestrator が振る fireId を
 *     SSE "fire"（受理）・"fireAsk"・"transcript"（soul 行）・"latency"・"selfFire"（発火結果）に載せる。
 *     判定の行（selfFire の speak-now-judgment / comment-judgment）には、きっかけの seq と行き先（action）を載せる。
 *   - 推論の範囲: SSE "fireAsk"（ask の時点の会話の窓の始まりと終わりの seq・復元しない）。
 *   - 遅延: SSE "latency"（1 返事 1 レコード・区間と合計と区分）。しきい値は snapshot の latencyThresholds。
 *   - 残量: snapshot の quota と SSE "quota"（Codex / ElevenLabs の残りの割合とリセット時刻・不明は null）。
 *   - 警告: snapshot の warnings と SSE "warnings"（状態で決まるもの・60 秒で消える出来事・./warnings.mjs）。
 *   - 圧縮中: snapshot の compacting（頭の会話の圧縮の最中だけ true・状態のピルの「圧縮中」）。started で true、
 *     finished / failed / 頭の作り直し（resetContextCompaction）で false。変わったら SSE "state" で押す。
 *   - 圧縮の目安: snapshot の compaction（`{ thresholdTokens }` = 圧縮を始める大きさ・直近の入力トークン）。
 *     POST /api/compact-threshold で変え（設定のロールのタブの下の頭の調整・旧「頭脳・会話」タブ）、onSetCompactThresholdTokens が保存と走っている
 *     compactor の差し替えを担う（cockpit.mjs）。
 *
 * ── 思い出す流れ（記憶の作り直し Wave 3 Domain D）──────────────────────────────────
 *  orchestrator の onRecallRequest（①の返事の中の `<recall 頼みごと>`）を思い出しの係（../mind/recall-desk.mjs）へ
 *  渡す。係は④（options.recallRunner・cockpit.mjs が Codex の使い捨てセッションで走らせる）→「避けるか」判定
 *  （options.recallJudge・既定は Decisions API）→ ①の発火（selfFire kind:"recall"）/ 黙って前置き（orchestrator の
 *  deferInstruction）を受け持つ。係の出来事は SSE "selfFire" の kind:"recall-step"（{ phase, request, … }・頼みごとは
 *  画面のログにだけ出す）と
 *  onRecallEvent（cockpit.mjs のターミナル 1 行・頼みごとは渡さない）へ。判定の失敗は judge-error の警告（source
 *  "recall"）、④の失敗は recall-error の警告（一回きりの出来事）で、そのうえ「見つからなかった」と同じ扱いで①へ届ける。
 *  自発の発火が OFF のときは結果をしゃべらせず黙って前置きで渡す（Wave 3 仕上げ）。recallRunner が無ければ係は作らない
 *  （目印は捨てる）。Discord モード Domain B から④はロールごとの束（options.roles の recall.run）から引く。
 *
 * ── 場と体験・ロールの一覧（Discord モード Domain B・discord-mode.md §4・§5）──────────────────────
 *  場（openStream / closeStream）は 1 本のまま「場の共通の段」と「体験の口」に分けた（案 A）。共通の段: ロールの一覧を
 *  固める・場の記録・判定と予定・会話の正本・声の engine と再生器（ロールごと）・目・頭のセッション・器・記憶の最後の保存。
 *  体験の口: 入口（配信はマイクの耳 1 本・Discord は人ごとの耳）・開いたあと（配信は YouTube）・断りの文面。配信の口はこの
 *  モジュールの中（streamExperience）、Discord の口は options.experiences.discord（Domain D）。耳は耳の束（../ears/ear-bundle.mjs）
 *  として場に見え、場は寿命と userSpeaking だけを使う。ロールに依る値（名前・場の口・声・④）は options.roles の束から引く。
 *
 * ── 既存コードは変更しない ────────────────────────────────────────────
 *  ear-pipeline / transcript-buffer / whisper-server / ffmpeg-capture は購読・呼び出しのみ。
 *  結線に必要なフックは全て既存 API（onVadEvent/onTranscript/onDiagnostic・transcriptBuffer.onDiscard・
 *  stats()）で足りる。
 */

import { spawn } from "node:child_process";
import { createVoiceIntuitionVenue, LOCAL_SPEAKER_ID } from "./voice-intuition-venue.mjs";
import { createCockpitAssets } from "./http/cockpit-assets.mjs";
import { createCockpitHttpServer } from "./http/cockpit-http-server.mjs";
import { boundVisionLogEvent } from "./view-logic/vision-log.mjs";
import { normalizeVoiceIntuitionSettings, validVoiceLevel } from "./view-logic/voice-intuition.mjs";
import { createCockpitSse } from "./http/cockpit-sse.mjs";
import { errMessage, readJsonBody, readJsonBodyStrict, sendJson } from "./http/http-messages.mjs";

import { createEarPipeline, STT_ENGINES } from "../ears/ear-pipeline.mjs";
import { createTranscriptBuffer, EVENT_SPEAKER, isEventEntry, isGameScreenEntry } from "../ears/transcript-buffer.mjs";
import { createEarBundle } from "../ears/ear-bundle.mjs";
import { loadElevenLabsApiKey } from "../ears/elevenlabs-stt.mjs";
import { DEFAULT_WHISPER_PORT } from "../ears/whisper-server.mjs";
// ローカルの文字起こしの語彙とモデルの存在確認だけ（sherpa-onnx-node は子プロセスだけが読む）。
import { isLocalSttEngine, checkLocalSttModel, LOCAL_STT_ENGINE_TITLES } from "../ears/local-stt/local-stt-engines.mjs";
import { createHaasSttPool } from "../ears/local-stt/haas-local-stt.mjs";
import { resolveFfmpegPath } from "../ears/ffmpeg-capture.mjs";
import { normalizeDevice } from "../cli/ears-cli.mjs";
import { isWindowTarget } from "../eyes/window-target.mjs";
import { listWindows as defaultListWindows } from "../eyes/window-list.mjs";
import { normalizeVisionHistorySettings } from "../eyes/vision-history.mjs";
import { createGameDialogueOcrScheduler } from "../eyes/game-dialogue-ocr-scheduler.mjs";
import { listAudioDevices as defaultListAudioDevices } from "../voice/audio-devices.mjs";
import { createYouTubeComments } from "../chat/youtube-comments.mjs";
import { toWireEntry } from "./cockpit-public-transcript.mjs";
import { createBargeInGate } from "../mind/barge-in.mjs";
import { createVisualThinking } from "./visual-thinking.mjs";
import { createLongTermVenue } from "./long-term-venue.mjs";
import { createLongTermIntuitionControl, validLongTermPreference } from "./long-term-intuition-control.mjs";
import { normalizeLongTermIntuitionSettings } from "../long-term-intuition/settings.mjs";
import { createFireScheduler } from "../mind/fire-scheduler.mjs";
import {
  createSpeakNowController,
  resolveSpeakNowQuestions,
  SPEAK_NOW_BACKCHANNEL_MIN_INTERVAL_MS
} from "../mind/speak-now.mjs";
import { createDecisionsJudge, createDecisionsQuestionsJudge, loadDecisionsApiKey } from "../mind/speak-now-decisions.mjs";
import { createCommentGuard, COMMENT_JUDGE_TIMEOUT_MS } from "../mind/comment-guard.mjs";
import {
  createCommentReactController,
  COMMENT_BUSY_POLICIES,
  DEFAULT_COMMENT_BUSY_POLICY,
  COMMENT_HOLD_MAX_AGE_MS,
  COMMENT_HOLD_MAX_COUNT
} from "../mind/comment-react.mjs";
import { commentReactionFireOptions, scheduledFireOptions, speakNowFireOptions } from "../mind/self-fire-request.mjs";
import { createRemoteVenueClose } from "./venue/remote-close.mjs";
import { createVenueLifecycle } from "./venue/lifecycle.mjs";
import { createNeutralVenue } from "./venue/neutral-venue.mjs";
import { createVenueDirectAudio } from "./venue/direct-audio.mjs";
import { fireAudioDiagnostic } from "./view-logic/fire-audio-log.mjs";
import { createVenueTaskResources } from "./venue/task-resources.mjs";
import { createReflectionWorkspace } from "../mind/reflection-workspace.mjs";
import { createRecallDesk } from "../mind/recall-desk.mjs";
/** @typedef {import("../mind/recall.mjs").RecallPhotos} RecallPhotos */
/** @typedef {import("../mind/recall-context.mjs").RecallContext} RecallContext */
/** @typedef {import("../mind/recall.mjs").RecallResult} RecallResult */
import { RECALL_JUDGE_TIMEOUT_MS, resolveRecallAvoidQuestions } from "../mind/recall.mjs";
import { resolveVenueWording } from "../mind/venue-wording.mjs";
import { venueEventLineText } from "../mind/venue-events.mjs";
import { isVenueTeachingName } from "../mind/soul-skills.mjs";
import { composeReplyLatency, resolveLatencyThresholds } from "../mind/fire-latency.mjs";
import {
  createWarningBoard,
  isCreditExhaustedError,
  quotaLowWarning,
  WARNING_EVENT_TTL_MS
} from "./warnings.mjs";
import { normalizeWindowTitle } from "../eyes/window-title.mjs";
import { checkDiscordVisionTarget, normalizeDiscordPrep } from "../discord/discord-experience.mjs";
import { BRAIN_IDS } from "../mind/brains.mjs";
import { DEFAULT_MODEL_IDENTITY, isRoleId, normalizeModelIdentity } from "../mind/model-identity.mjs";
import { normalizeCompactThresholdTokens } from "../mind/context-compactor.mjs";

/** コクピット既定 host（loopback 束縛・外に開かない）。 */
export const DEFAULT_COCKPIT_HOST = "127.0.0.1";
/** コクピット既定ポート（whisper 8178 / AivisSpeech 10101 / editor 5173 系と離す）。 */
export const DEFAULT_COCKPIT_PORT = 8181;
/** 状態スナップショットに載せる直近転写の件数（タブ開き直し時の復元用）。 */
export const DEFAULT_TRANSCRIPT_HISTORY = 200;
/**
 * 声の方式（設定キー `ttsEngine`・ロールの声の方式と同じ語彙・声の差し替え Wave 3）。配信の組み直しからはロールの声が
 * 決める（applyRoleResult）。POST /api/stream/start（旧 /api/ears/start）の body `ttsEngine` は後方互換で受ける。
 */
export const TTS_ENGINES = Object.freeze(["aivis", "elevenlabs"]);
/** 声の engine の状態の語彙（VoiceEngine の status と同じ + まだ知らない unknown）。 */
const VOICE_STATUSES = Object.freeze(["unknown", "connecting", "up", "reconnecting", "down"]);
/** 声の状態の理由（警告 tts-reconnecting / tts-down の detail）の上限字数。キーの置き場所を示す Start 失敗の理由が収まる長さ。 */
const VOICE_REASON_MAX_CHARS = 160;

/**
 * 声の状態の理由を表示用に整える（制御文字を除き・空なら null・長ければ切る）。
 * @param {unknown} reason
 * @returns {string | null}
 */
function clipVoiceReason(reason) {
  if (typeof reason !== "string") return null;
  const text = reason.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  if (text.length === 0) return null;
  return text.length > VOICE_REASON_MAX_CHARS ? `${text.slice(0, VOICE_REASON_MAX_CHARS - 1)}…` : text;
}

/**
 * 場で選べる体験の種類（Discord モード Domain B・discord-mode.md §4.3・§4.5）。POST /api/stream/start（旧 /api/ears/start）の
 * body `experience` と snapshot の `stream.experience` の語彙。body に無ければ "stream"（今の画面・テストの互換）。
 */
export const VENUE_EXPERIENCES = Object.freeze(["stream", "discord"]);
/** 体験を省いたときの既定（配信）。 */
export const DEFAULT_VENUE_EXPERIENCE = "stream";
/**
 * Discord の体験の口が渡されていない（この版の操縦席には Discord の入口が無い）のに Discord の場を開こうとしたときの断り
 * （503・場は開かない・stream.error には残さない）。Discord の入口は Domain D で `src/discord/` の部品が作り、cockpit.mjs が
 * `experiences.discord` として渡す。
 */
export const DISCORD_EXPERIENCE_UNAVAILABLE_MESSAGE =
  "Discord の体験はまだ使えない（この操縦席には Discord の入口が無い）";
/**
 * Discord の場の間に話し始めの方式を替えようとしたときの断り（Discord モード Domain F・409・何も変えない）。Discord では話し始めは
 * speak-now に固定（scope §23・discord-mode.md §8）。
 */
export const DISCORD_SPEAK_START_FIXED_MESSAGE = "Discord の通話では話し始めは speak-now に固定（替えられない）";
/**
 * Discord の場の間に YouTube のコメントにつなごうとしたときの断り（Discord モード Domain G・F の追認 (2)・409・何も変えない）。
 * Discord の場にはコメントが無い（discord-mode.md §4.3 の表「開いたあと: なし」・§8 コメント反応は Discord では作らない）。
 */
export const DISCORD_CHAT_CONNECT_REFUSED_MESSAGE = "Discord の通話の間は YouTube のコメントにつながない（通話を終えてから）";
/**
 * 場が閉じていてコメントを積む正本が無いときの診断（chatBufferAbsent）の文面（Discord モード Domain G: 正本は場のもの・
 * discord-mode.md §3.1。「耳が無い」ではなく「場が開いていない」）。
 */
export { CHAT_BUFFER_ABSENT_MESSAGE } from "../chat/youtube-comments.mjs";
/** 配信のマイクの耳を耳の束に束ねるときの名前（束の中の key）。 */
const STREAM_EAR_KEY = "mic";
/**
 * snapshot の `stream.connection` の値（Discord モード Domain D・discord-mode.md §4.5・§6.1）。Discord の場の間だけ:
 * "joining" = VC に入っている途中、"joined" = 入っている、"disconnected" = 途中で切れた（場は閉じない・ライブラリのつなぎ直しに
 * 任せる。つながり直せば "joined" に戻る）。配信の場・閉じている間は null。
 * Discord モード Domain I（§13.3）: "outside" = どの VC にもいない（自分で抜けた・外から切られた〔閉じのコード 4014〕。場は開いた
 * まま VC の外で待っている・耳は聞いていない・発火は not-in-vc で断る）。
 */
export const VENUE_CONNECTION_STATES = Object.freeze(["joining", "joined", "disconnected", "outside"]);

/** 入る・抜ける・移る（POST /api/discord/vc）の action（Discord モード Domain I）。 */
export const VENUE_VC_ACTIONS = Object.freeze(["join", "leave", "move"]);

/** 入る・抜ける・移るを Discord の場の外で断る文面（Discord モード Domain I）。 */
export const DISCORD_VC_NOT_OPEN_MESSAGE = "Discord の場が開いていない（「Discord の VC に入る」で場を開いてから）";

/** VC の外の間の手動の Fire の断りの文面（Discord モード Domain I・§13.3）。 */
export const NOT_IN_VC_FIRE_MESSAGE = "VC に入ってから押す（VC の外では発火しない）";

/** 咳払いの落とし（段階 2）の「判定なし」の警告の id（上の帯・一回きりの出来事・場ごとに 1 回）。 */
export const COUGH_FILTER_OFF_WARNING_ID = "cough-filter-off";

/**
 * 咳払いの落としの「判定なし」の警告の文言（cough-filter-stage2-plan.md §1・§2 の 6）。ear-pipeline の診断 audioTaggingOff の
 * reason（決まった語）ごとに 1 つ。上の帯の既存の警告（「文字起こしが止まっている」など）に揃えた日本語の決まった 1 行
 * （文字起こしの文字・名前・id・子の理由〔sherpa のエラー文・パス〕は入れない・Domain B で英語から直した）。
 * not-configured / disabled（利用者が切った・ローカル以外）は警告しないので載せない。
 */
export const COUGH_FILTER_OFF_WARNINGS = Object.freeze(
  /** @type {Record<string, { kind: string; severity: "warn"; message: string; detail: string | null }>} */ ({
    "model-not-found": Object.freeze({
      kind: "cough-filter-off",
      severity: "warn",
      message: "咳の聞き分けが止まっている（モデルが無い）",
      detail: "取得: node apps/soul/agent/scripts/fetch-local-stt-models.mjs --only ced-tiny"
    }),
    "failed-to-load": Object.freeze({
      kind: "cough-filter-off",
      severity: "warn",
      message: "咳の聞き分けが止まっている（モデルを読み込めない）",
      detail: null
    })
  })
);

/**
 * 場が開きかけ・閉じかけ・開いているときの断りの文面（体験の口が文面を持たないときの既定・配信は配信の文面を持つ）。
 * @param {string} phase
 */
function genericVenueBusyMessage(phase) {
  return phase === "opening"
    ? "場を開いている途中（少し待ってからもう一度）"
    : phase === "closing"
      ? "場を閉じている途中（記録中・少し待ってからもう一度）"
      : "場が開いている（閉じてから始め直す）";
}

/**
 * 外から渡された体験の口（Discord は Domain D で `src/discord/` の部品が作る）を、場が呼ぶ形に揃える。入口を開く・閉じる口
 * （openEntrance / closeEntrance）が無ければ使わない（null）。口の約束は createCockpitServer の options.experiences を参照。
 * @param {"stream" | "discord"} kind
 * @param {any} mouth
 */
export function normalizeVenueExperience(kind, mouth) {
  if (!mouth || typeof mouth !== "object") return null;
  if (typeof mouth.openEntrance !== "function" || typeof mouth.closeEntrance !== "function") return null;
  return Object.freeze({
    kind,
    directAudio: mouth.directAudio ?? null,
    // Discord モード Domain D: 下見・取りやめ・閉じる口には場の口（control = roles・prepareEars・stopEars・changed）を 2 つ目の
    // 引数で渡す（配信の口は使わない）。
    /** @param {any} request @param {any} [control] */
    prepareEntrance: (request, control) =>
      typeof mouth.prepareEntrance === "function" ? mouth.prepareEntrance(request, control) : { ok: true, plan: null },
    /** @param {any} prepared @param {any} [control] */
    abortEntrance: (prepared, control) => {
      if (typeof mouth.abortEntrance === "function") mouth.abortEntrance(prepared, control);
    },
    /** @param {any} plan @param {any} venue */
    openEntrance: (plan, venue) => mouth.openEntrance(plan, venue),
    /** @param {{ hadEars: boolean; shutdown: boolean; retainGuildLease?: boolean }} info @param {any} [control] */
    closeEntrance: (info, control) => mouth.closeEntrance(info, control),
    // Discord モード Domain D: 接続の状態（snapshot の stream.connection・知らない値は null）。
    connectionStatus: () => {
      const value = typeof mouth.connectionStatus === "function" ? mouth.connectionStatus() : null;
      return VENUE_CONNECTION_STATES.includes(value) ? value : null;
    },
    // Discord モード Domain I: 今いる VC の名前（snapshot の stream.vcName・文字列でなければ null・id は載せない）。
    voiceChannelKey: () => mouth.voiceChannelKey?.() ?? null,
    voiceChannelName: () => {
      const value = typeof mouth.voiceChannelName === "function" ? mouth.voiceChannelName() : null;
      return typeof value === "string" && value.length > 0 ? value : null;
    },
    getChatMaterials: kind === "discord" && typeof mouth.getChatMaterials === "function"
      ? () => mouth.getChatMaterials()
      : null,
    chat: kind === "discord" && typeof mouth.chat?.list === "function" && typeof mouth.chat?.select === "function"
      ? Object.freeze({
        list: () => mouth.chat.list(),
        select: (/** @type {unknown} */ channelId) => mouth.chat.select(channelId)
      })
      : null,
    // Discord モード Domain I: 入る / 抜ける / 移る と同じサーバーの VC の一覧（POST / GET /api/discord/vc）。無ければ null（409）。
    vc:
      mouth.vc &&
      typeof mouth.vc.join === "function" &&
      typeof mouth.vc.leave === "function" &&
      typeof mouth.vc.move === "function"
        ? Object.freeze({
            join: (/** @type {unknown} */ channelId) => mouth.vc.join(channelId),
            leave: () => mouth.vc.leave(),
            move: (/** @type {unknown} */ channelId) => mouth.vc.move(channelId),
            list: typeof mouth.vc.list === "function" ? () => mouth.vc.list() : null,
            current: typeof mouth.vc.current === "function" ? () => mouth.vc.current() : null
          })
        : null,
    // Discord モード Domain D: 場を開く・閉じる途中の想定外の例外の文面。口が文面を持てば生のエラー文を渡さない。
    /** @param {"opening" | "closing"} phase @param {string} detail */
    unexpectedErrorMessage: (phase, detail) => {
      const text = typeof mouth.unexpectedErrorMessage === "function" ? mouth.unexpectedErrorMessage(phase) : null;
      if (typeof text === "string" && text.length > 0) return text;
      return phase === "closing" ? `場を閉じる途中で想定外のエラー（${detail}）` : `場を開けない（想定外のエラー: ${detail}）`;
    },
    // Discord モード Domain D: 準備の口（一覧の読み込み・準備の読み書き）。無ければ null（その API は 503）。
    catalog: typeof mouth.catalog === "function" ? () => mouth.catalog() : null,
    prep:
      mouth.prep && typeof mouth.prep.get === "function" && typeof mouth.prep.set === "function"
        ? Object.freeze({ get: () => mouth.prep.get(), set: (/** @type {unknown} */ patch) => mouth.prep.set(patch) })
        : null,
    // Discord モード Domain G: その体験の見る窓（目）の置き場（GET / POST /api/discord/vision-target）。無ければ null。
    visionTarget:
      mouth.visionTarget && typeof mouth.visionTarget.get === "function" && typeof mouth.visionTarget.set === "function"
        ? Object.freeze({
            get: () => mouth.visionTarget.get(),
            set: (/** @type {unknown} */ value, processName) => mouth.visionTarget.set(value, processName)
          })
        : null,
    // Discord モード Domain G（設計 §4.3 の 7「見る窓は体験の準備で選んだもの。選んでいなければ起こさない」）: 場の目を起こすか。
    // 口が持たなければ起こす（今の配信と同じ）。読めなければ起こさない側に倒す。
    eyesWanted: () => {
      if (typeof mouth.eyesWanted !== "function") return true;
      try {
        return mouth.eyesWanted() === true;
      } catch {
        return false;
      }
    },
    afterOpen: () => {
      if (typeof mouth.afterOpen === "function") mouth.afterOpen();
    },
    foldAfterOpen: () => {
      if (typeof mouth.foldAfterOpen === "function") return mouth.foldAfterOpen();
    },
    /** @param {string} phase */
    busyMessage: (phase) => {
      const text = typeof mouth.busyMessage === "function" ? mouth.busyMessage(phase) : null;
      return typeof text === "string" && text.length > 0 ? text : genericVenueBusyMessage(phase);
    },
    // Discord モード Domain C: 語の組・①に足す体験の教え・判定の組。null は配信の既定（形の崩れは作るときに投げる・
    // normalizeVenueWords）。
    ...normalizeVenueWords(mouth)
  });
}

/**
 * 体験の口の言葉と判定の組を確かめて揃える（Discord モード Domain C・discord-mode.md §3.4・§8 の b）。どれも null / 無しなら
 * 配信の既定（②④・skills/recall.md の配信の語・①に足す教えは無し・今の speak-now の問い）。形が崩れていれば TypeError
 * （黙って配信の言葉に混ぜない・口を渡した所で早く気づく）。
 *  - wording: 語の組（venue-wording.mjs の VENUE_WORDING_KEYS の項目を全部持つ・どれも 1 行以内）。
 *  - teaching: ①に足す体験の教えの名前（`venue-<体験の種類>`・ファイルは `skills/venue-<体験の種類>.md`・soul-skills.mjs の
 *    venueTeachingName）。
 *  - judgeSet: 判定の組 `{ speakNow?, recallAvoid? }`。speakNow は speak-now の問いの組（speak-now.mjs の resolveSpeakNowQuestions）、
 *    recallAvoid は思い出しの「避けるか」の問いの組（recall.mjs の resolveRecallAvoidQuestions・Discord モード Domain F）。
 * @param {any} mouth
 * @returns {{ wording: any; teaching: string | null; judgeSet: { speakNow: any; recallAvoid: any } | null }}
 */
export function normalizeVenueWords(mouth) {
  const wording = mouth && mouth.wording != null ? resolveVenueWording(mouth.wording) : null;
  const teachingValue = mouth ? mouth.teaching : null;
  if (teachingValue != null && !isVenueTeachingName(teachingValue)) {
    throw new TypeError(`venue experience teaching must be a venue teaching name (venue-<experience>); got ${String(teachingValue)}.`);
  }
  const teaching = teachingValue == null ? null : /** @type {string} */ (teachingValue);
  const judgeSetValue = mouth ? mouth.judgeSet : null;
  /** @type {{ speakNow: any; recallAvoid: any } | null} */
  let judgeSet = null;
  if (judgeSetValue != null) {
    if (typeof judgeSetValue !== "object" || Array.isArray(judgeSetValue)) {
      throw new TypeError("venue experience judgeSet must be an object.");
    }
    const extra = Object.keys(judgeSetValue).filter((k) => k !== "speakNow" && k !== "recallAvoid");
    if (extra.length > 0) throw new TypeError(`venue experience judgeSet has unknown items: ${extra.join(", ")}.`);
    judgeSet = Object.freeze({
      speakNow: judgeSetValue.speakNow != null ? resolveSpeakNowQuestions(judgeSetValue.speakNow) : null,
      recallAvoid: judgeSetValue.recallAvoid != null ? resolveRecallAvoidQuestions(judgeSetValue.recallAvoid) : null
    });
  }
  return { wording, teaching, judgeSet };
}

/**
 * 入口の口（prepareEntrance / openEntrance）の結果を揃える（`{ ok:false, reason }` だけを失敗とみなす）。
 * @param {any} result @param {string} fallback
 * @returns {{ ok: true; [key: string]: any } | { ok: false; reason: string }}
 */
function normalizeEntranceResult(result, fallback) {
  if (result && typeof result === "object" && result.ok === false) {
    return { ok: false, reason: typeof result.reason === "string" && result.reason ? result.reason : fallback };
  }
  return result && typeof result === "object" ? { ...result, ok: true } : { ok: true };
}

/** loopback リテラルのみ許容（非 loopback は外部露出になるため拒否）。 */
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);

/**
 * host が loopback であることを保証する（非 loopback は throw）。
 * @param {string} host
 * @returns {string}
 */
export function assertLoopbackHost(host) {
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new Error(
      `cockpit-server: host must be loopback (127.0.0.1/::1/localhost); got "${host}". ` +
        "コクピットは外部公開しない（UX §4・blocking 基準 3）。"
    );
  }
  return host;
}

/**
 * dshow の `-list_devices true` 出力からデバイス名を構造化抽出する純関数。
 *
 * 2 系統の ffmpeg 出力形式に両対応する:
 *  (旧) セクション見出し `DirectShow audio devices` / `DirectShow video devices` の下に `"名前"`。
 *  (新) 各行に `"名前" (audio)` / `"名前" (video)` の種別サフィックス。
 * `Alternative name "@device_..."` 行は直前デバイスの別名として畳む（種別行としては数えない）。
 *
 * @param {string} text  ffmpeg stderr 全文。
 * @returns {{ audio: Array<{ name: string; alternativeName: string | null }>; video: Array<{ name: string; alternativeName: string | null }> }}
 */
export function parseDshowDeviceList(text) {
  /** @type {Array<{ name: string; alternativeName: string | null }>} */
  const audio = [];
  /** @type {Array<{ name: string; alternativeName: string | null }>} */
  const video = [];
  /** @type {"audio" | "video" | null} */
  let section = null;
  /** @type {typeof audio | null} */
  let lastList = null;

  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (line.length === 0) continue;

    if (/DirectShow video devices/i.test(line)) {
      section = "video";
      continue;
    }
    if (/DirectShow audio devices/i.test(line)) {
      section = "audio";
      continue;
    }

    // Alternative name 行（引用符を含むが device 名ではない）を先に処理する。
    const alt = line.match(/Alternative name\s+"([^"]+)"/i);
    if (alt) {
      if (lastList && lastList.length > 0) {
        lastList[lastList.length - 1].alternativeName = alt[1];
      }
      continue;
    }

    // device 名行: 引用符で囲まれた名前 + 任意の (audio)/(video) サフィックス。
    const m = line.match(/"([^"]+)"\s*(?:\((audio|video)\))?/i);
    if (m) {
      const name = m[1];
      const explicitKind = m[2] ? m[2].toLowerCase() : null;
      const kind = explicitKind ?? section;
      if (kind === "audio") {
        audio.push({ name, alternativeName: null });
        lastList = audio;
      } else if (kind === "video") {
        video.push({ name, alternativeName: null });
        lastList = video;
      }
      // 種別不明（セクション外・サフィックスなし）は採らない。
    }
  }

  return { audio, video };
}

/**
 * ffmpeg のデバイス列挙を実行して音声デバイス一覧を構造化して返す（録音はしない）。
 * dshow の一覧は stderr に出るので stderr を集めてパースする。spawnImpl 注入でテスト可能。
 *
 * @param {object} [options]
 * @param {string} [options.inputFormat]  既定 win32→"dshow"。
 * @param {string} [options.ffmpegPath]   既定 PATH 解決（env FFMPEG_PATH）。
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {number} [options.timeoutMs=5000]  列挙のハング保険。
 * @param {typeof spawn} [options.spawnImpl]
 * @param {typeof setTimeout} [options.setTimeoutImpl]
 * @param {typeof clearTimeout} [options.clearTimeoutImpl]
 * @returns {Promise<{ devices: Array<{ name: string; alternativeName: string | null }>; inputFormat: string; error: string | null }>}
 */
export function enumerateDevices(options = {}) {
  const inputFormat = options.inputFormat ?? (process.platform === "win32" ? "dshow" : "");
  const ffmpegPath = resolveFfmpegPath(options.ffmpegPath, options.env);
  const spawnImpl = options.spawnImpl ?? spawn;
  const setTimeoutImpl = options.setTimeoutImpl ?? setTimeout;
  const clearTimeoutImpl = options.clearTimeoutImpl ?? clearTimeout;
  const timeoutMs = options.timeoutMs ?? 5000;

  return new Promise((resolve) => {
    let stderrText = "";
    let settled = false;
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null;

    const finish = (/** @type {{ devices: any[]; inputFormat: string; error: string | null }} */ result) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeoutImpl(timer);
      resolve(result);
    };

    /** @type {import("node:child_process").ChildProcess} */
    let child;
    try {
      child = spawnImpl(
        ffmpegPath,
        ["-hide_banner", "-f", inputFormat || "dshow", "-list_devices", "true", "-i", "dummy"],
        { stdio: ["ignore", "ignore", "pipe"] }
      );
    } catch (err) {
      finish({ devices: [], inputFormat, error: `ffmpeg spawn failed: ${errMessage(err)}` });
      return;
    }

    timer = setTimeoutImpl(() => {
      try {
        child.kill();
      } catch {
        // best-effort
      }
      finish({ devices: [], inputFormat, error: `device enumeration timed out after ${timeoutMs}ms.` });
    }, timeoutMs);
    if (timer && typeof (/** @type {any} */ (timer).unref) === "function") {
      /** @type {any} */ (timer).unref();
    }

    if (child.stderr) {
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk) => {
        stderrText += chunk;
      });
    }
    child.on("error", (err) => {
      finish({ devices: [], inputFormat, error: `ffmpeg spawn failed: ${errMessage(err)}` });
    });
    child.on("exit", () => {
      // -list_devices は dummy 入力で必ず非 0 終了する。一覧は stderr に出ているのでパースする。
      const parsed = parseDshowDeviceList(stderrText);
      finish({ devices: parsed.audio, inputFormat, error: null });
    });
  });
}

/**
 * 「最後に選んだデバイス / Channel URL」の in-memory settings store（既定・no-op 永続）。
 * file-backed 実体は Domain B が供給する（テストがディスクに触れないための分離）。
 * @param {string | null} [initialDevice]
 * @param {string | null} [initialChannelUrl]  S3 追撃 domain-c: Channel URL の初期値（テスト用）。
 * @returns {{
 *   getLastDevice: () => string | null;
 *   setLastDevice: (device: string | null) => void;
 *   getLastChannelUrl: () => string | null;
 *   setLastChannelUrl: (url: string | null) => void;
 *   getStreamOcrEnabled: () => boolean;
 *   setStreamOcrEnabled: (enabled: boolean) => void;
 *   getDirectAudioSettings: () => { stream: boolean; discord: boolean };
 *   setDirectAudioEnabled: (experience: "stream" | "discord", enabled: boolean) => boolean;
 *   getVisualIntuitionSettings: () => { stream: boolean; discord: boolean };
 *   setVisualIntuitionEnabled: (venue: "stream" | "discord", enabled: boolean) => boolean;
 *   getVoiceIntuitionSettings: () => { stream: import("./view-logic/voice-intuition.mjs").VoiceLevel; discord: import("./view-logic/voice-intuition.mjs").VoiceLevel };
 *   setVoiceIntuitionLevel: (venue: "stream" | "discord", level: import("./view-logic/voice-intuition.mjs").VoiceLevel) => boolean;
 *   getScreenGazeSettings: () => { stream: boolean; discord: boolean };
 *   setScreenGazeEnabled: (venue: "stream" | "discord", enabled: boolean) => boolean;
 *   getLongTermIntuitionSettings: () => ReturnType<typeof normalizeLongTermIntuitionSettings>;
 *   setLongTermIntuitionSettings: (venue: "stream" | "discord", value: { enabled: boolean; threshold: number }) => boolean;
 *   getVisionHistory: () => ReturnType<typeof normalizeVisionHistorySettings>;
 *   setVisionHistory: (value: unknown) => void;
 * }}
 */
export function createInMemorySettingsStore(initialDevice = null, initialChannelUrl = null) {
  let lastDevice = initialDevice;
  let lastChannelUrl = initialChannelUrl;
  let streamOcrEnabled = true;
  const visualIntuition = { stream: true, discord: true };
  const voiceIntuition = normalizeVoiceIntuitionSettings(null);
  const screenGaze = { stream: true, discord: true };
  const longTermIntuition = normalizeLongTermIntuitionSettings();
  let visionHistory = normalizeVisionHistorySettings();
  const directAudio = { stream: false, discord: false };
  const windowAudio = { stream: false, discord: false };
  return {
    getLastDevice: () => lastDevice,
    setLastDevice: (device) => {
      lastDevice = device;
    },
    getLastChannelUrl: () => lastChannelUrl,
    setLastChannelUrl: (url) => {
      lastChannelUrl = url;
    },
    getVisualIntuitionSettings: () => ({ ...visualIntuition }),
    getVoiceIntuitionSettings: () => ({ ...voiceIntuition }),
    setVoiceIntuitionLevel(venue, level) {
      voiceIntuition[venue] = level;
      return true;
    },
    getScreenGazeSettings: () => ({ ...screenGaze }),
    setScreenGazeEnabled(venue, enabled) {
      screenGaze[venue] = enabled;
      return true;
    },
    getLongTermIntuitionSettings: () => normalizeLongTermIntuitionSettings(longTermIntuition),
    setLongTermIntuitionSettings(venue, value) {
      if (!validLongTermPreference(venue, value)) throw new TypeError("invalid long-term intuition preference");
      longTermIntuition[venue] = { enabled: value.enabled, threshold: value.threshold };
      return true;
    },
    setVisualIntuitionEnabled(venue, enabled) {
      visualIntuition[venue] = enabled;
      return true;
    },
    getVisionHistory: () => ({ ...visionHistory }),
    setVisionHistory: (value) => { visionHistory = normalizeVisionHistorySettings(value); },
    getDirectAudioSettings: () => ({ ...directAudio }),
    getWindowAudioSettings: () => ({ ...windowAudio }),
    setWindowAudioEnabled(experience, enabled) {
      windowAudio[experience] = enabled;
      return true;
    },
    setDirectAudioEnabled(experience, enabled) {
      directAudio[experience] = enabled;
      return true;
    },
    getStreamOcrEnabled: () => streamOcrEnabled,
    setStreamOcrEnabled: (enabled) => {
      streamOcrEnabled = enabled;
    }
  };
}

/**
 * fetch（WHATWG の bad port）とブラウザが接続を拒む「禁止ポート」。listen(0) で OS が偶然これを選ぶと
 * 操縦席の画面も fetch も繋がらないので、選ばれたら開き直す（OS の動的ポート範囲が狭い環境で起きる）。
 */
const FETCH_FORBIDDEN_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109,
  110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530,
  531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190,
  5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080
]);

/** listen(0) で禁止ポートを引いたときの開き直しの上限。 */
const MAX_PORT_REROLLS = 50;

/**
 * コクピット・サーバを作る（listen() で開き・close() で全畳み）。
 *
 * @param {object} [options]
 * @param {import("node:http").Server} [options.reservedServer]
 * @param {{id: string, finish: (outcome: object) => Promise<void>}} [options.remoteVenue]
 * @param {number} [options.port=DEFAULT_COCKPIT_PORT]  0 で自動割当（テスト用）。
 * @param {string} [options.host=DEFAULT_COCKPIT_HOST]  loopback リテラルのみ許容。
 * @param {string} [options.indexHtml]      配信する HTML 文字列（最優先）。
 * @param {string} [options.indexHtmlPath]  配信する HTML のファイルパス（B が本体を渡す）。
 * @param {string} [options.uiRootPath]     操縦席 UI アセット（vendor/ui/view-logic の .mjs ツリー）の静的配信
 *   ルート。既定は本モジュールのディレクトリ（= 実 UI ツリー）。トラバーサル防止・許可拡張子 .mjs・
 *   許可サブツリー限定でこの配下だけを配る。
 * @param {string} [options.inputFormat]    ffmpeg 入力フォーマット（既定 win32→dshow）。
 * @param {number} [options.transcriptHistory=DEFAULT_TRANSCRIPT_HISTORY]  状態に載せる直近転写件数。
 * @param {{ getLastDevice: () => any; setLastDevice: (d: any) => any; getStreamOcrEnabled?: () => boolean; setStreamOcrEnabled?: (enabled: boolean) => void; getVisionHistory?: () => unknown; setVisionHistory?: (settings: unknown) => void;
 *   getVisualIntuitionSettings?: () => { stream: boolean; discord: boolean }; setVisualIntuitionEnabled?: (venue: "stream" | "discord", enabled: boolean) => boolean;
 *   getVoiceIntuitionSettings?: () => { stream: import("./view-logic/voice-intuition.mjs").VoiceLevel; discord: import("./view-logic/voice-intuition.mjs").VoiceLevel };
 *   setVoiceIntuitionLevel?: (venue: "stream" | "discord", level: import("./view-logic/voice-intuition.mjs").VoiceLevel) => boolean;
 *   getScreenGazeSettings?: () => { stream: boolean; discord: boolean }; setScreenGazeEnabled?: (venue: "stream" | "discord", enabled: boolean) => boolean;
 *   getLongTermIntuitionSettings?: () => ReturnType<typeof normalizeLongTermIntuitionSettings>;
 *   setLongTermIntuitionSettings?: (venue: "stream" | "discord", value: { enabled: boolean; threshold: number }) => boolean;
 *   getDirectAudioSettings?: () => { stream: boolean; discord: boolean }; setDirectAudioEnabled?: (experience: "stream" | "discord", enabled: boolean) => boolean;
 *   getWindowProcess?: (kind: "stream" | "discord") => string | null;
 *   getWindowAudioSettings?: () => { stream: boolean; discord: boolean }; setWindowAudioEnabled?: (experience: "stream" | "discord", enabled: boolean) => boolean }} [options.settingsStore]
 *   既定は in-memory。get/set は同期でも Promise でもよい（await する）。
 *   音声の直接入力の設定は同期で読み、保存できたら true を返す。
 * @param {import("./venue/neutral-venue.mjs").NeutralOptions} [options.neutral]
 * @param {{ isSupported: () => boolean; maxDurationMs?: number; onSessionRequiredChange?: (required: boolean) => void }} [options.directAudio]
 * @param {ReturnType<typeof import("./venue/window-audio.mjs").createVenueWindowAudio>} [options.windowAudio]
 * @param {ReturnType<typeof import("./venue/window-capture.mjs").createVenueWindowCapture>} [options.windowCapture]
 *   現在の実効モデルと捕捉の保持時間。会話に必要なセッションの種別が変わったら同期で通知する。
 * @param {object} [options.pipelineOptions]  createEarPipeline へ渡す追加設定（whisper/segmenter/asr 等）。
 * @param {typeof createEarPipeline} [options.pipelineFactory]  テスト注入（既定 createEarPipeline）。
 * @param {(opts?: object) => Promise<{ devices: any[]; inputFormat: string; error: string | null }>} [options.enumerateDevicesImpl]
 *   デバイス列挙の差し替え（テスト注入。既定は enumerateDevices）。
 * @param {() => number} [options.nowImpl]  uptime 用時計（既定 Date.now）。
 * @param {(url: string | null) => void | Promise<void>} [options.onSetChannelUrl]
 *   Channel URL 設定フック（S3 追撃 domain-c）。POST /api/channel が受けた URL を渡す。
 *   **cockpit-server は channel の中身を知らない**（責務境界）: URL を lazyChannel / settings に載せ、
 *   session/player の spawn 判断をするのは Domain B（scripts/cockpit.mjs）の役目。ここは POST を
 *   フックに橋渡しし、state に channelStatus() を載せるだけ。未注入なら POST /api/channel は 503。
 * @param {() => (object | null)} [options.channelStatus]
 *   Channel の現況（redact 済み・{ configured, url, connection } 等）を返す。state snapshot に載せる。
 *   **token を平文で含めないこと**（Domain B が redactToken を通した値を返す）。未注入なら channel:null。
 * @param {(title: string | null, processName?: string) => void | Promise<void>} [options.onSetVisionTarget]
 *   視覚発火の対象ウインドウ設定フック（S5「目が開く」・POST /api/channel の写経）。POST /api/vision-target
 *   が受けた title（前後の空白を保持・空白だけならクリア=null）を渡す。**cockpit-server は対象タイトルの永続化実体を
 *   知らない**（責務境界: Channel URL と同型・実体は cockpit.mjs が settings へ橋渡しする）。未注入なら
 *   POST /api/vision-target は 503。
 * @param {() => (object | null)} [options.visionTargetStatus]
 *   視覚発火の対象ウインドウの現況（`{ title: string | null }`）を返す。state snapshot に載せる。
 *   未注入なら visionTarget:null。
 * @param {{hasBody: () => boolean, gazeTarget: () => import("../channel/channel-client.mjs").GazeTarget | null}} [options.screenGaze]
 * @param {(hooks: {onReady: () => void, onReset: () => void, onEvent: (event: object) => void, nowImpl: () => number, getGazeTarget: () => import("../channel/channel-client.mjs").GazeTarget | null}) => any} [options.visualExperienceFactory]
 * @param {(event: object) => void} [options.onVisualIntuition]
 * @param {{ store: { load: (speakerId: string) => unknown; save: (speakerId: string, data: any) => unknown }; connected?: boolean;
 *   onRecord?: (record: object) => void }} [options.voiceIntuition]
 *   声の直観。未注入なら声を測らない。connected が偽なら印を記録するだけで、考える機会は作らない。
 * @param {() => {roleId: string, dir: string, ready: Promise<unknown>} | null} [options.getLongTermMemoryPlace]
 * @param {() => object} [options.getLongTermIntuitionSettings]
 * @param {typeof import("../long-term-intuition/runtime.mjs").createLongTermRuntime} [options.longTermRuntimeFactory]
 * @param {(event: object) => void} [options.onLongTermIntuition]
 * @param {typeof createReflectionWorkspace} [options.reflectionWorkspaceFactory]
 * @param {Pick<ReturnType<typeof import("../eyes/vision-history.mjs").createVisionHistory>, "setSource" | "stop">} [options.visionHistory]
 * @param {Parameters<typeof createGameDialogueOcrScheduler>[0] & { getTarget: () => string | null }} [options.gameDialogueOcr]
 * @param {(opts?: object) => Promise<{ windows: Array<{ pid: number; processName: string; title: string }> } | { error: { kind: string; message: string } }>} [options.listWindowsImpl]
 *   ウインドウ列挙の差し替え（テスト注入。既定は Domain A の `listWindows`・**実 PowerShell を起動する**）。
 *   GET /api/windows が呼ぶ。
 * @param {(opts?: object) => Promise<{ devices: Array<{ id: string; name: string }> } | { error: { kind: string; message: string } }>} [options.listAudioDevicesImpl]
 *   出力オーディオデバイス列挙の差し替え（テスト注入。既定は Domain A の `listAudioDevices`・**実
 *   PowerShell を起動する**）。GET /api/audio-devices が呼ぶ（S6「会話が続く」・魂の声の出力先選択）。
 * @param {(name: string | null) => void | Promise<void>} [options.onSetAudioDevice]
 *   出力デバイス設定フック（S6・POST /api/vision-target の写経）。POST /api/audio-device が受けた
 *   name（trim 済み・空はクリア=null）を渡す。**cockpit-server は永続化・常駐プレイヤーの再起動実体を
 *   知らない**（責務境界: vision target と同型・実体は cockpit.mjs が settings/player へ橋渡しする）。
 *   未注入なら POST /api/audio-device は 503。
 * @param {() => (object | null)} [options.audioDeviceStatus]
 *   出力デバイスの現況（`{ name: string | null }`）を返す。state snapshot に載せる。未注入なら
 *   audioDevice:null。
 * @param {(hooks: {
 *   getBuffer: () => any;
 *   getScreenRecorder: (buffer: any) => import("../mind/reflection-workspace.mjs").AcceptScreens | undefined;
 *   getChatMaterials: (buffer: any) => import("../discord/discord-chat-materials.mjs").ChatMaterial[] | null;
 *   getTaskDocuments: (buffer: any) => Array<{id:string,name:string,kind?:string}> | null;
 *   getLocalTaskResults: (buffer: any) => { text: string; delivered: () => void } | null;
 *   onState: (state: string) => void;
 *   onFire: (info: object) => void;
 *   onDiagnostic: (diag: object) => void;
 *   onSoulTranscript: (entry: object) => void;
 *   onVisionCaptured: (info: object) => void;
 *   onUsage: (info: object) => void;
 *   onAsk: (info: object) => void;
 *   onTrace: (trace: object) => void;
 *   onLatency: (info: object) => void;
 *   onRecallRequest: (info: { request: string; fireId: number | null; recallContext?: RecallContext }) => void;
 *   getRecallScope?: (buffer: any) => import("../mind/recall-context.mjs").RecallScope | null;
 *   onLocalTaskRequest: (info: { request: string; fireId: number | null }) => void;
 *   canRequestRecall: (buffer: any) => boolean;
 *   getDirectAudioInput: (buffer: any) => ReturnType<ReturnType<typeof createVenueDirectAudio>["getInput"]>;
 *   initialKilled: boolean;
 * }) => { fire: (fireOptions?: object) => Promise<object>; getState: () => string; dispose: () => void;
 *   interrupt?: (atMs?: number) => Promise<object>; kill?: (atMs?: number) => Promise<object>; revive?: () => void; getKilled?: () => boolean;
 *   deferInstruction?: (text: string, source?: string, recallPhotos?: RecallPhotos, recallContext?: RecallContext) => boolean;
 *   discardDeferredInstructions?: (source: string) => void }} [options.fireOrchestratorFactory]
 *   発火オーケストレータのファクトリ（S3 Domain A の追加的結線・未注入時は POST /api/fire・/api/vision-fire
 *   が 503）。cockpit が握る getBuffer（= 場の会話の正本・場が閉じていれば null）と broadcast フックを渡し、
 *   返った orchestrator の fire()/fire({vision:true}) を POST /api/fire・POST /api/vision-fire で await
 *   する。onState/onFire/onDiagnostic/onSoulTranscript は SSE（soul/fire/diagnostic/transcript）
 *   へ broadcast される。**S5**: onVisionCaptured/onUsage は SSE
 *   （visionCaptured/usage）へ broadcast される（domain-c.md §）。fireVisionError は既存 onDiagnostic
 *   経由（diagnostic イベントに kind フィールドが乗る）。**S8**: initialKilled はサーバのキル状態正本
 *   （born-killed・下の `killed` 変数）を生成時に渡す。orchestrator が kill/revive/getKilled を持てば
 *   POST /api/kill がそれらを呼ぶ（未対応でも 503 にはならない・fireOrchestrator 自体の有無だけがゲート）。
 *   **操縦席の作り直し 1 回目**: onAsk（推論の範囲）は SSE "fireAsk"、onLatency（発火の中の遅延）は文字起こし・判定の
 *   区間を足して SSE "latency" へ。fire() には `{ cause }`（きっかけ）を渡す。
 *   本番は Domain B が session/speak/channel/player を結線した createFireOrchestrator を返す。
 * @param {boolean} [options.selfFireInitialEnabled=false]
 *   S6「会話が続く」自発発火（呼びかけ/区切り/沈黙）の初期 ON/OFF。既定 OFF。orchestrator 注入時のみ
 *   スケジューラを生成し、onVadEvent/onTranscript を回す。永続トグル（UI/設定）は Domain D が
 *   `setSelfFireEnabled` を継ぎ目に配線する。scheduler は純ロジック（fire-scheduler.mjs・LLM 非依存）。
 *   起動時の初期値は呼び出し側（cockpit.mjs）が settings から読んでここへ渡す（Domain D §）。
 * @param {(enabled: boolean) => void | Promise<void>} [options.onSetSelfFireEnabled]
 *   自発発火トグルの永続化フック（S6・POST /api/self-fire が呼ぶ・vision target と同型）。
 *   **cockpit-server は永続化実体を知らない**（実体は cockpit.mjs が settings へ橋渡しする）。
 *   未注入でも POST /api/self-fire 自体は 503 にならない（scheduler があれば切替は効く。永続化のみ
 *   スキップ）。
 * @param {typeof createFireScheduler} [options.fireSchedulerFactory]
 *   fireScheduler のファクトリ（テスト注入用・既定 createFireScheduler・fireOrchestratorFactory と
 *   同型の差し替えパターン）。本番は指定しない（挙動不変）。テストは fake scheduler を注入し、
 *   onFireRequest コールバックへ直接 kind を渡してタイマー駆動の語彙（interjection 等）の vision
 *   振り分けを即時に検証できる。
 * @param {boolean} [options.bargeInInitialEnabled=true]
 *   「朗読と合いの手」barge-in トグルの初期 ON/OFF（裁定 1「既定 ON」・selfFireInitialEnabled とは
 *   **既定が逆**）。orchestrator が interrupt を持つときのみ機械弁（createBargeInGate）を生成し、
 *   生成時にこの値を渡す（born-disabled: 永続 OFF 値が起動直後から gate へ効く・構築後の setEnabled
 *   後追いはしない＝割り込み窓を作らない）。起動時の初期値は呼び出し側（cockpit.mjs）が settings から
 *   読んでここへ渡す（selfFireInitialEnabled と同型）。
 * @param {(enabled: boolean) => void | Promise<void>} [options.onSetBargeInEnabled]
 *   barge-in トグルの永続化フック（POST /api/barge-in が呼ぶ・onSetSelfFireEnabled と同型）。
 *   **cockpit-server は永続化実体を知らない**（実体は cockpit.mjs が settings へ橋渡しする）。
 *   未注入でも POST /api/barge-in 自体は 503 にならない（gate があれば切替は効く。永続化のみ
 *   スキップ）。
 * @param {string} [options.verbosityInitialMode="normal"]
 *   口数モード（quiet/normal/chatty）の初期値（wave 計画「口数配線」§2 裁定 A）。既定 "normal"。
 *   orchestrator 注入時のみ生成される fireScheduler の createFireScheduler({ verbosity }) へ渡す
 *   （selfFireInitialEnabled と同型・scheduler が無ければ意味を持たない）。起動時の初期値は呼び出し側
 *   （cockpit.mjs）が settings から読んでここへ渡す。
 * @param {(mode: string) => void | Promise<void>} [options.onSetVerbosity]
 *   口数モードの永続化フック（POST /api/verbosity が呼ぶ・onSetSelfFireEnabled と同型）。
 *   **cockpit-server は永続化実体を知らない**（実体は cockpit.mjs が settings へ橋渡しする）。
 *   未注入でも POST /api/verbosity 自体は 503 にならない（scheduler があれば切替は効く。永続化のみ
 *   スキップ）。
 * @param {(roleId: string) => ({ ok: true; verbosity?: string; speakStartMode?: string; ttsEngine?: string }
 *   | { ok: false; reason?: string } | Promise<any>)} [options.onSetRole]
 *   ロールを選ぶフック（配信の組み直し Domain A・POST /api/role が呼ぶ・旧 onSetBrain の置き換え）。roleId は形を
 *   確かめ済み（英小文字の id）。知らないロールなら `{ ok:false, reason }`（→ 400）。選べたら新しいロールの口数・
 *   話し始め・声の方式を返す（サーバの scheduler と Start の既定に入れる）。**cockpit-server はロールの中身・
 *   永続化・頭のホットスワップを知らない**（実体は cockpit.mjs）。場が閉じていない間（開いている・開きかけ・閉じかけ）は
 *   呼ばずに 409（場の途中でロールを替えない・配信の組み直し Domain D）。未注入なら POST /api/role は 503。
 * @param {() => (object | null)} [options.roleStatus]
 *   ロールの現況（`{ id, displayName, brain, body, roles: [{ id, displayName, brain }] }`）。state snapshot の `role` に
 *   載せる（未注入なら null）。性格の指示の本文は載せない。配信の組み直し Domain E からは、ロールの編集の画面が読む
 *   持ち物（`name`・`voice`・`verbosity`・`speakStartMode`・`editable`）も載る（サーバは中身を見ずにそのまま載せる）。
 * @param {(patch: object) => ({ ok: true; verbosity?: string; speakStartMode?: string; ttsEngine?: string }
 *   | { ok: false; reason?: string } | Promise<any>)} [options.onUpdateRole]
 *   今のロールを編集するフック（配信の組み直し Domain E・POST /api/role/edit が呼ぶ）。patch は画面のロールの編集の
 *   中身（名前・モデル・声・口数・話し始め・体）。確かめと永続化は cockpit.mjs（断るなら `{ ok:false, reason }` → 400・
 *   throw → 500）。編集できたら口数・話し始め・声の方式を返す（POST /api/role と同じく scheduler と Start の既定に入れる）。
 *   場が閉じていない間は呼ばずに 409（場の途中でロールの持ち物を替えない・stream-restructure.md §2.1・§3）。未注入なら 503。
 * @param {(input: { id: string; name: string | null }) => ({ ok: true; verbosity?: string; speakStartMode?: string; ttsEngine?: string }
 *   | { ok: false; reason?: string; conflict?: boolean } | Promise<any>)} [options.onCreateRole]
 *   今のロールを写して新しいロールを作り、そのロールを選ぶフック（配信の組み直し Domain E・POST /api/role/new が呼ぶ）。
 *   id は形（Windows の予約名を含めて）を確かめ済み。同じ id があれば `{ ok:false, conflict:true }` → 409。場が閉じていない
 *   間は呼ばずに 409。未注入なら 503。
 * @param {ReadonlyArray<{ kind: string; severity: "warn" | "alert"; message: string; detail?: string | null }>} [options.startupWarnings]
 *   起動時に上の帯へ出しておく警告（配信の組み直し Domain E: 起動時の引っ越しの失敗）。状態で決まる警告として起動の間
 *   ずっと出る（直らない＝次の起動でもう一度確かめる）。
 * @param {() => (object | null)} [options.brainStatus]
 *   頭脳の現況（`{ brain: string, credentialHealth: boolean }`・今のロールが指す頭）を返す。state snapshot に載せる
 *   （audioDevice/channel と同型）。credentialHealth は資格情報ファイルの**存在確認のみ**（中身は読まない）。
 *   brain の状態正本は cockpit.mjs 側にあり、起動時の現況もこの status が運ぶ（サーバは brain 状態を
 *   二重管理せず・別途 initial 値は持たない）。未注入なら snapshot の brain:null。
 * @param {() => (Readonly<import("../mind/model-identity.mjs").ModelIdentity> | null | undefined)} [options.currentRoleIdentity]
 *   今のロールの名前を返す request/handling-time provider（配信の組み直し Domain A・旧 currentBrainIdentity）。
 *   起動スクリプトのロールの選択を正本とし、Whisper/scheduler/public snapshot/判定の名前が同じ provider を読む。
 *   形だけを確かめ（model-identity.mjs の normalizeModelIdentity）、cody / chappy 以外の名前もそのまま通す。
 *   brainStatus が未注入でも snapshot.brain.identity だけは provider から構成する。頭は名前を持たないので、
 *   provider が無ければ identity は null（画面は中立の題）。
 * @param {ReadonlyArray<string>} [options.notices]
 *   起動時の知らせ（配信の組み直し Domain A: ロールへの引っ越しの結果の行）。snapshot の `notices` に載せ、
 *   操縦席のログのタブに出す（起動 1 回分・引っ越しが無ければ空）。
 * @param {{
 *   isKnownId?: (roleId: string) => boolean;
 *   getProfile: (brainId: string) => { body: string; hasOverride: boolean };
 *   save: (brainId: string, instruction: string) => boolean | Promise<boolean>;
 *   reset: (brainId: string) => boolean | Promise<boolean>;
 *   getRevision: () => number;
 *   getSoulSkills?: () => ReadonlyArray<{ name: string; path: string; body: string }>;
 * }} [options.conversationInstructionHooks]
 *   Dedicated local API hooks for the effective per-brain conversation-instruction body. The hook owns
 *   durable persistence and increments its revision only after a successful write; the server exposes the
 *   body only through /api/conversation-instructions/:brainId.
 *   getSoulSkills（任意・記憶の作り直し Wave 3 仕上げ）: 魂が①の固定の指示にいつも足す教え（skills/）の名前・置き場・
 *   本文。同じ API の応答に soulSkills として載せ、会話指示の編集画面が読むだけで見せる（編集の口は無い）。
 * @param {(opts: { source: string }) => { start: () => Promise<void>; stop: () => void; getState: () => string; getSource: () => string; onMessage: (fn: (msg: any) => void) => () => void; onStatus: (fn: (state: string) => void) => () => void; onDiagnostic: (fn: (info: any) => void) => () => void }} [options.chatClientFactory]
 *   S7「視聴者が混ざる」チャット器官のファクトリ（本番は Domain C の `createLiveChatClient`・テストは
 *   fake 器官 factory を注入して実ネットに出さない）。POST /api/chat/connect で `factory({ source })` を
 *   生成し start()・onMessage→ingestChatMessage / onStatus→broadcastChatStatus /
 *   onDiagnostic→broadcastChatDiagnostic を繋ぐ（ear-pipeline の POST 駆動遅延起動と同じ流儀）。
 *   **cockpit-server は器官の中身（innertube 取得）を知らない**（責務境界: fireOrchestratorFactory と
 *   同型・実体は cockpit.mjs が注入する）。未注入なら POST /api/chat/connect は 503。
 * @param {(source: string | null) => void | Promise<void>} [options.onSetChatSource]
 *   配信 source の永続化フック（S7・onSetChannelUrl の写経）。Connect 時と POST /api/chat/source（欄に入れた値の保存・
 *   配信の組み直し 仕上げ）で受けた source（trim 済み・空は null）を渡す。**cockpit-server は永続化実体を知らない**
 *   （実体は cockpit.mjs が settings へ橋渡しする）。未注入でも Connect 自体は成立する（永続化のみスキップ）。
 * @param {() => ({ source: string | null } | null)} [options.chatSourceStatus]
 *   記憶済みの配信 source（`{ source }`）を返す。state snapshot の `chat.source`（入力欄の既定復元用・
 *   Connect 前/切断後も残る）に載せる。未注入なら chat.source:null。この値（前回の起動から残っている値）だけでは
 *   「配信を始める」はつながない（つなぐのはこの起動で入れた・Connect した source だけ・startChatForStream）。
 * @param {() => (Promise<void | string> | void)} [options.onMemoryRecord]
 *   手動「今日を記録」フック（POST /api/memory-record が呼ぶ）。**cockpit-server は記憶の書き出し/保存を
 *   知らない**（実体は cockpit.mjs の保存の係・ライブ転写取得含め呼び出し側の責務）。フックの
 *   throw は 500 にせず握って続行する（記録失敗で操作を止めない・failure-tolerant）。未注入なら
 *   POST /api/memory-record は 503。場が開いていなければ呼ばずに 409（配信の組み直し Domain D）。記憶の ON/OFF（POST /api/memory）は撤去した（記憶の作り直し Wave 2・全部残す）。
 * @param {(roleId: string) => {ok: boolean}} [options.onResetShortTermMemory] 確認済みの短期記憶を同期で削除する。
 * @param {() => (object | null)} [options.memoryStatus]
 *   記憶の現況（`{ lastRecordAtMs: number | null, recording: boolean }`）を返す。
 *   state snapshot の `memory` に載せる（brainStatus/audioDeviceStatus と同型）。未注入なら
 *   snapshot の memory:null。変わったら呼び出し側が `memoryStatusChanged()` で知らせる。配信の組み直し Domain E からは
 *   記憶のタブの「どのロールの記憶か」（`available`・`roleId`・`roleName`・`dir`）も載る（サーバは中身を見ない）。
 * @param {{
 *   renewRecords?: () => (void | Promise<void>);
 *   openSession?: () => ({ ok: boolean; reason?: string } | void | Promise<{ ok: boolean; reason?: string } | void>);
 *   connectBody?: () => ({ ok: boolean; reason?: string } | void | Promise<{ ok: boolean; reason?: string } | void>);
 *   closeSession?: (reflection?: import("../mind/codex-reflection.mjs").VenueReflection) => (void | Promise<void | import("../mind/codex-reflection.mjs").ReflectionResult>);
 *   closeBody?: () => (void | Promise<void>);
 *   saveFinal?: (transcript: ReadonlyArray<any>, materials?: import("./venue/task-resources.mjs").VenueWriterMaterials, onUnconfirmedExit?: () => void, strict?: boolean, previous?: {recording?: string|null; organising?: string|null}, completed?: import("./venue/role-hooks.mjs").FinalReflection) => (void | {recording?: string|null; organising?: string|null} | Promise<void | {recording?: string|null; organising?: string|null}>);
 * }} [options.streamHooks]
 *   場（配信を始める / 終える）の cockpit.mjs 側の口（配信の組み直し Domain D・stream-restructure.md §3）。
 *   **cockpit-server は記録・頭のセッション・器・記憶の中身を知らない**（実体は cockpit.mjs の createStreamVenueHooks）。
 *   - renewRecords: 始める 2（場の記録を作り直す: この場の記憶の保存の持ち回り・頭の文脈の記録のファイル・置き場の準備）。
 *   - openSession: 始める 5（頭のセッションをロールのモデルと指示で作る）。`ok:false` なら場を開かない。
 *   - connectBody: 始める 6（ロールに体があれば器につなぐ。体なしは何もしない）。`ok:false` なら場を開かない
 *     （reason は「runtime-player が起動していないか、channel が開いていない」の知らせ）。
 *   - closeSession / closeBody: 畳む（頭のセッション・器。器は体の有無に関わらず畳む）。始めるの途中の失敗の巻き戻しでも呼ぶ。
 *   - saveFinal: 終える 3（写した転写と資料で記憶の最後の保存をして待つ）。記憶の整理
 *     Domain C から、整理の時期なら続けて③整理役を走らせ、終わるまで待つ（上限なし・Ctrl+C で打ち切る）。その間
 *     cockpit.mjs が setMemoryOrganising(true) で知らせる（snapshot の stream.organising）。
 *   どれも任意（無ければ飛ばす）。throw は握る（始める口の throw は失敗として扱う）。
 *   Discord モード Domain B: 6 つの口は「ロールごとの束」の口（discord-mode.md §4.4・§5）。options.roles を渡さないときは、
 *   この streamHooks・currentRoleIdentity・onPrepareVoiceEngine・recallRunner から束を 1 つ作る（今のテストと互換）。
 * @param {ReadonlyArray<{
 *   id?: () => (string | null);
 *   identity?: () => any;
 *   hooks?: object;
 *   voice?: { prepare?: (engine: "aivis" | "elevenlabs") => any; startResources?: () => void };
 *   recall?: { run: (job: import("../mind/recall-desk.mjs").RecallJob) => Promise<RecallResult>; prepare?: (job: import("../mind/recall-desk.mjs").RecallJob) => () => Promise<RecallResult> } | null;
 * }> | (() => ReadonlyArray<any>)} [options.roles]
 *   場に入るロールの一覧（Discord モード Domain B・discord-mode.md §5）。要素は「ロールごとの束」: identity（名前・whisper の
 *   手がかり・呼びかけの照合・判定に渡す名前・soul の行の id と名前）、hooks（場の口 6 つ = streamHooks と同じ形）、voice
 *   （prepare = 声の engine の用意・始める 6・`ok:false` なら場を開かない／startResources = 再生器を起こす・始める 6・待たない・
 *   投げても場は止めない）、recall（④思い出し役を走らせる口）。サーバはロールに依る値をこの束からだけ引く。場が開くとき（始める
 *   1）に一覧ごと固め、閉じるまで同じ一覧を使う。最初の的では長さ 1（cockpit.mjs の createVenueRoleBundle が今のロールを包む）。
 *   関数なら呼んだ時点の一覧。渡さなければ上の個別の口から束を 1 つ作る。orchestrator・判定の部品・声の方式の値は今はサーバに
 *   1 つ（ロールの切り替えをまたいで生きる今のふるまいのまま・2 つ目のロールのときに束へ）。
 * @param {(roleId: string | undefined, model: string | undefined) => import("../roles/role-store.mjs").Role | null} [options.resolveDiscordVenueRole]
 * @param {() => void} [options.releaseDiscordVenueVoice]
 * @param {{ discord?: object }} [options.experiences]
 *   場の体験の口（Discord モード Domain B・discord-mode.md §4.2 案 A・§4.3）。配信（"stream"）の口はサーバの中にある（マイクの耳
 *   と YouTube を包む）。Discord の口は Domain D で `src/discord/` の部品が作り、cockpit.mjs が `experiences.discord` として渡す。
 *   渡されていなければ `experience: "discord"` の始めるは 503 で断る（場は開かない）。口の約束（どれも場の段から呼ばれる）:
 *   - prepareEntrance(request)（任意）: 入口の下見（始める 5 の前半・声の engine の用意より前）。`{ ok:false, reason }` なら開かない。
 *     `{ ok:true, plan?, voiceKind? }` の plan は openEntrance へそのまま渡る。
 *   - abortEntrance(prepared)（任意）: 下見のあとで開かないと決まったとき（声の engine を用意できなかった）。
 *   - openEntrance(plan, venue): 入口を開く（始める 5）。venue = { transcriptBuffer（場の正本 = 積む口）,
 *     earTranscriptMouth({ engine }) → (entry, meta) => void（耳ごとの口・どの耳にも同じものを渡せば N 重にならない）,
 *     createEars()（耳の束・createEarBundle）, onVadEvent（場の VAD の口）, onDiagnostic, roles（固めたロールの一覧） }。
 *     `{ ok:true, ears }`（ears = 耳の束。場は寿命と userSpeaking だけを使う）か `{ ok:false, reason }`（場は開かない）。
 *   - closeEntrance({ hadEars, shutdown }): 入口を閉じる（閉じる段・場が正本を手放し耳の束を畳んだあと。shutdown = サーバを閉じる）。
 *   - afterOpen()（任意）: 開いたあと（始める 10・待たない）。foldAfterOpen()（任意）: その片付け（閉じる段の最初）。
 *   - busyMessage(phase)（任意）: 開きかけ・閉じかけ・開いているときの断りの文面。
 *   Discord モード Domain D で足した口（どれも任意・配信の口は使わない）:
 *   - prepareEntrance / abortEntrance / closeEntrance の 2 つ目の引数 control = { roles（固めたロールの一覧）, prepareEars(engine)
 *     （文字起こしのキー・モデルを確かめて耳を「起こしている途中」に・`{ ok, earPlan }`）, stopEars()（耳の状態を Stopped に・冪等）,
 *     earsListening(), earStarted(engine), earFailed(engine, reason), changed()（snapshot を放送し直す） }。openEntrance の venue にも
 *     同じ口と createEar(spec)（人ごとの耳を配信の耳と同じ組み立てで作る・束ねて起こすのは体験の側）を足した。
 *   - openEntrance が `{ ok:false }` を返したときは、入口が自分で畳む（耳の束・接続など。場は closeEntrance を呼ばない）。
 *   - closeEntrance は開いていなくても・二重でも呼ばれる（冪等に作る）。
 *   - connectionStatus()（snapshot の stream.connection・VENUE_CONNECTION_STATES）。
 *   - unexpectedErrorMessage(phase)（場を開く・閉じる途中の想定外の例外の文面。生のエラー文は渡さない）。
 *   - catalog()（POST /api/discord/catalog）・prep = { get, set }（GET / POST /api/discord/prep）。
 *   Discord モード Domain G で足した口（どれも任意）:
 *   - visionTarget = { get, set }（GET / POST /api/discord/vision-target・その体験の見る窓（目）・配信の見る窓とは別）。
 *   - eyesWanted()（場の目を起こすか・false なら始める 7 で目を起こさない。口が持たなければ起こす = 配信と同じ）。
 *   Discord モード Domain I で足した口（どれも任意・discord-mode.md §13.2・§13.3）:
 *   - vc = { join(channelId), leave(), move(channelId), list()? }（POST / GET /api/discord/vc・場の段は触らない）。結果は
 *     `{ ok:true }` か `{ ok:false, code, reason }`。voiceChannelName()（snapshot の stream.vcName・今いる VC の名前）。
 *   - control / venue に pauseEars()（耳を「聞いていない」に・文字起こしの方式と稼働時間は残す。earsListening() で聞いているに戻る）、
 *     hushVoice()（VC から抜けた瞬間に鳴っている返事を割り込みと同じ切り方で止める）、vcEvent(event)（VC の出来事の合図。
 *     `{ kind, channelName?, fromChannelName?, name?, via? }`・id は渡さない。control の記録を書く。Domain J が正本の出来事の行にする）。
 *   - wording / teaching / judgeSet（任意・Discord モード Domain C）: 語の組（②④・skills/recall.md・思い出しの結果を①に渡す
 *     文面）・①に足す体験の教えの名前（`venue-<体験の種類>`）・判定の組 `{ speakNow, recallAvoid }`（speak-now の問いの組・
 *     思い出しの「避けるか」の問いの組。recallAvoid は Domain F）。無ければ配信の既定。
 *     形は normalizeVenueWords が確かめる。渡り方: 判定の組は始める 3（判定を作り直す所）、語の組は思い出しの係（始める 3）と
 *     venueContext()（cockpit.mjs が②の保存を頼んだ時点・①のセッションを作る時点・会話指示の編集画面で読む）、教えは venueContext()。
 * @param {(tokens: number) => void | Promise<void>} [options.onSetCompactThresholdTokens]
 *   圧縮を始める大きさ（直近の入力トークン・整数で 5 万〜45 万）の変更フック（POST /api/compact-threshold が呼ぶ・
 *   onSetBargeInEnabled と同型）。**cockpit-server は圧縮の実体を知らない**（実体は cockpit.mjs が settings 永続 +
 *   走っている compactor の setThresholdTokens で担う＝次の確認から効く）。未注入なら POST /api/compact-threshold は 503。
 * @param {() => ({ thresholdTokens: number } | null)} [options.contextCompactionStatus]
 *   圧縮の目安の現況（`{ thresholdTokens }`）を返す。state snapshot の `compaction` に載せる（memoryStatus と同型・
 *   未注入なら null）。
 * @param {(enabled: boolean) => void | Promise<void>} [options.onSetCodexFastMode]
 *   ①チャッピーの Codex の頭の fast（service tier "priority"）の ON/OFF の変更フック（POST /api/codex-fast が呼ぶ・
 *   onSetCompactThresholdTokens と同型）。**cockpit-server は fast の実体を知らない**（実体は cockpit.mjs が settings
 *   永続 + 次の受理の configuration に載せる＝次の返事から効く）。未注入なら POST /api/codex-fast は 503。
 * @param {() => ({ enabled: boolean; applicable: boolean; supported: boolean | null } | null)} [options.codexFastStatus]
 *   fast の現況（enabled = 設定・applicable = 今の頭が Codex か・supported = 今の頭のモデルが priority を持つか
 *   （まだ確かめていなければ null））。state snapshot の `codexFast` に載せる（未注入なら null）。変わったら
 *   呼び出し側が `codexFastStatusChanged()` で知らせる。
 * @param {(engine: "parakeet" | "zipformer") => ({ ok: true } | { ok: false; reason: string })} [options.localSttModelCheck]
 *   ローカルの文字起こし（parakeet / zipformer）のモデルが揃っているか（既定 checkLocalSttModel = vendor/models を
 *   見る）。耳の Start（「配信を始める」の 4）ごとに呼び、揃っていなければ耳を開かずに始めるを失敗にする（ElevenLabs の
 *   キー切れと同じ流儀）。
 * @param {(() => object | null) | object} [options.localSttSettings]
 *   ローカルの文字起こしの設定（{ threads, preRollMs, silencePadMs, hotwords, hotwordsScore }・範囲外は既定）。関数なら
 *   「配信を始める」ごとに読む（設定ファイルの書き換えが次の場から効く）。pipeline の stt.local へそのまま渡す。
 * @param {"whisper" | "elevenlabs" | "parakeet" | "zipformer" | "haas"} [options.sttEngineInitial="whisper"]
 *   文字起こしの方式の初期選択（操縦席の文字起こし選択・cockpit-stt-selection.md）。起動時の値は
 *   呼び出し側（cockpit.mjs）が settings から読んでここへ渡す（selfFireInitialEnabled と同型）。
 *   選択は POST /api/stream/stt-engine で保存する。旧 start API の body `sttEngine` も引き続き受ける。
 * @param {(engine: string, options?: { strict?: boolean }) => void | Promise<void>} [options.onSetSttEngine]
 *   文字起こしの方式の永続化フック（設定変更では strict: true、起動時は失敗寛容）。
 * @param {() => ({ ok: true; apiKey: string } | { ok: false; reason: string })} [options.elevenLabsApiKeyProvider]
 *   ElevenLabs のキーを返す（既定 loadElevenLabsApiKey = `apps/soul/agent/.env.elevenlabs.local` を
 *   コード内で直接読む・process.env に入れない）。「配信を始める」ごとに読む。キーは pipeline へ渡すだけで、
 *   state/SSE/ログ/エラーには載せない。
 * @param {"aivis" | "elevenlabs"} [options.ttsEngineInitial="aivis"]
 *   声の方式の初期選択（声の差し替え Wave 3 Domain E・voice-swap-wave-plan.md §3）。sttEngineInitial の写経:
 *   起動時の値は cockpit.mjs が settings から読んで渡す（未知値は aivis）。配信の組み直しからは今のロールの声の方式
 *   （ロールの選択・編集・新規の applyRoleResult）が現況を決め、「配信を始める」ごとに onSetTtsEngine で書き戻す。
 *   POST /api/stream/start（旧 /api/ears/start）の body `ttsEngine` は後方互換で受ける（画面は送らない）。
 * @param {(engine: string) => void | Promise<void>} [options.onSetTtsEngine]
 *   声の方式の永続化フック（「配信を始める」で呼ぶ・失敗寛容）。**cockpit-server は永続化実体を知らない**。
 * @param {(engine: "aivis" | "elevenlabs") => ({ ok: boolean; reason?: string } | Promise<{ ok: boolean; reason?: string }>)} [options.onPrepareVoiceEngine]
 *   耳の Start で声の engine を用意する口（cockpit.mjs が engine の作成・作り直し・ElevenLabs のキーの読み込みを
 *   担う。**cockpit-server は engine の実体もキーも知らない**）。耳を開く前に呼び、`ok:false` なら Start を失敗に
 *   する（理由は STT のキー切れと同じく Start の応答とエラー欄へ。理由にキーは含めない前提）。未注入なら呼ばない。
 *   engine の状態は cockpit.mjs が `setVoiceEngineStatus` で知らせる。
 * @param {(info: any) => void} [options.onScribeTurn]
 * @param {(info: { engine: string; latencyMs: number | null }) => void} [options.onSttLatency]
 *   you の転写 1 件ごとの遅延（数字のみ・本文は渡さない）。cockpit.mjs が標準出力に 1 行書く
 *   （画面の行の横の遅延表示は出さない方針・合意 §4.2）。
 * @param {() => void} [options.onEarsStarted]
 *   耳の Start が成功したときに呼ぶ（画面キャプチャの撮る係を立ち上げる口・
 *   discussion/ai-cohost/research/vision-capture-latency-2026-10.md §4 の 2）。待たない・失敗しても耳は止めない。
 *   Discord モード Domain B: 呼ぶのは場の共通の段（始める 6・7 = 入口が開いたあと・頭のセッションの前）。onEyesStart の旧名
 *   （目と声の出口をまとめて起こしていた口・今のテストの互換）。
 * @param {() => void} [options.onEarsStopped]
 *   耳の Stop と close() のときに呼ぶ（撮る係を止める口）。冪等な実装を渡す前提（耳が起動していなくても呼ぶ）。
 *   Discord モード Domain B: 呼ぶのは場の共通の段（閉じる段の入口を閉じる直前・close()）。onEyesStop の旧名。
 * @param {() => void} [options.onEyesStart]
 *   目（画面を撮る係）を起こす口（Discord モード Domain B・場の共通の段の 7）。onEarsStarted と同じ時に呼ぶ（両方あれば旧名が先）。
 * @param {() => void} [options.onEyesStop]
 *   目を止める口（Discord モード Domain B）。onEarsStopped と同じ時に呼ぶ（両方あれば旧名が先）。
 * @param {"classic" | "speak-now"} [options.speakStartModeInitial="classic"]
 *   話し始めの方式（speak-now 合意 §5 の「話し始め: 従来 / speak-now」）の初期値。サーバ単体の既定は
 *   "classic"（従来・無退行）で、操縦席の初回既定 speak-now は呼び出し側（cockpit.mjs の settings 橋渡し）が
 *   決める（selfFireInitialEnabled と同型）。"speak-now" の間は fireScheduler の turn-end / call /
 *   interjection を止め、you の転写ごとに speak-now の判定を回す（src/mind/speak-now.mjs）。
 *   scheduler が無ければ意味を持たない。
 * @param {(mode: string) => void | Promise<void>} [options.onSetSpeakStartMode]
 *   話し始めの方式の永続化フック（POST /api/speak-start が呼ぶ・onSetVerbosity と同型の失敗寛容）。
 * @param {(request: import("../mind/speak-now-decisions.mjs").JudgeRequest) =>
 *   Promise<{ choice: string; probs?: Record<string, number>; latencyMs?: number }>} [options.speakNowJudge]
 *   speak-now の判定エンジン（テスト注入用）。既定は Decisions API 実装（createDecisionsJudge・キーは
 *   decisionsApiKeyProvider で判定ごとに読む・タイムアウト 3 秒）。
 * @param {() => ({ ok: true; apiKey: string } | { ok: false; reason: string })} [options.decisionsApiKeyProvider]
 *   Decisions API のキーの読み口（既定 loadDecisionsApiKey = `.env.decisions.local` を直接読む・
 *   process.env に入れない）。キーは state/SSE/ログ/エラーに載せない。
 * @param {(info: object) => void} [options.onSpeakNowJudgment]
 *   判定ごとの記録（遅延・選択・確率・行き先 or 失敗理由。会話の本文は渡さない）。cockpit.mjs が標準出力に
 *   1 行書く（合意 §5）。Discord モード Domain H: 同じ info を session-usage の judgment の行にもする。失敗のときは
 *   判定の失敗が種類を持っていれば `errorKind`（no-key / network / auth / http / timeout / shape）と `errorStatus`
 *   （HTTP の状態の数）も載る（持っていなければ今の形のまま）。
 * @param {(info: { cause: string | null; reason: string; vision: boolean }) => void} [options.onFireRefused]
 *   発火の要求を断ったときの口（Discord モード Domain H・discord-mode.md §13.7・失敗寛容）。cause はきっかけの種類
 *   （speak-now・manual・recall・silence・comment-react など）、reason は断った理由。次の 3 か所から呼ぶ（同じ断りを
 *   2 度呼ばない）: 場が開いていない間の自発の発火（requestSelfFire の stream-not-open）・場が開いていない間の手動の
 *   Fire（refuseManualFireOutsideStream の stream-not-open）・orchestrator が受理しなかった発火（onFire の
 *   accepted:false = killed・busy・ears-not-running・empty-window・vision-no-target）。cockpit.mjs が session-usage の
 *   fire-refused の行にする。きっかけのほかの欄（コメントの id など）は渡さない。
 * @param {(info: { control: string; from?: boolean | null; to?: boolean | null }) => void} [options.onControl]
 *   つまみの切り替えの口（Discord モード Domain H・失敗寛容）。POST /api/self-fire（control "self-fire"）・
 *   /api/barge-in（"barge-in"）・/api/kill（"kill"）を受け付けたときに、前後の真偽を渡す。Domain I〜K は VC に入る・
 *   抜ける・移る・切れたを、サーバの中の reportControl（この口を包む）から同じ口で渡す（名前の一覧は
 *   session-usage-log.mjs の USAGE_CONTROL_KINDS）。cockpit.mjs が session-usage の control の行にする。
 * @param {number} [options.backchannelMinIntervalMs=SPEAK_NOW_BACKCHANNEL_MIN_INTERVAL_MS]
 *   相槌どうしの最小間隔（前の相槌を喋り始めてから次の相槌を喋らせない時間・既定 8 秒・
 *   discussion/ai-cohost/decisions/speak-now/backchannel.md §2）。0 なら歯止めなし。cockpit.mjs が settings の
 *   `backchannelMinIntervalSec` から渡す（commentHoldMaxAgeMs と同型）。
 * @param {(comment: { text: string; displayName: string | null; name: string }) =>
 *   (import("../mind/comment-guard.mjs").CommentGuardDecision | Promise<import("../mind/comment-guard.mjs").CommentGuardDecision>)} [options.commentGuard]
 *   コメントの弾く判定（discussion/ai-cohost/decisions/comment-react/integration.md §1-3）。既定は Decisions API
 *   実装（createCommentGuard・タイムアウト 5 秒・キーは decisionsApiKeyProvider で判定ごとに読む）。**全モード**
 *   （KILL 中・自発 OFF・従来モードも）で、通ったコメントだけを転写バッファに積む。テスト注入用に同期で
 *   `{ pass, kind }` を返してもよい（そのときは従来どおり同期で追記・放送する）。
 * @param {(request: { input: string; instructions: string; choices: ReadonlyArray<{ value: string; description: string }> }) =>
 *   Promise<{ choice: string; probs?: Record<string, number>; latencyMs?: number }>} [options.commentReactJudge]
 *   コメントの反応する判定（合意 §1-6・speak-now モードの間だけ）。既定は Decisions API 実装（createDecisionsJudge・
 *   タイムアウト 5 秒）。
 * @param {"hold" | "drop"} [options.commentBusyPolicyInitial="hold"]
 *   忙しい間に届いたコメントの扱い（"hold" = あとで拾う・既定 / "drop" = 見逃す・合意 §2）の初期値。
 * @param {(policy: string) => void | Promise<void>} [options.onSetCommentBusyPolicy]
 *   その永続化フック（POST /api/comment-busy が呼ぶ・onSetSpeakStartMode と同型の失敗寛容）。
 * @param {number} [options.commentHoldMaxAgeMs=COMMENT_HOLD_MAX_AGE_MS]  あとで拾う: 届いてから捨てるまで（約 20 秒）。
 * @param {number} [options.commentHoldMaxCount=COMMENT_HOLD_MAX_COUNT]  あとで拾う: まとめる件数（新しい方から 3 件）。
 * @param {(info: object) => void} [options.onCommentJudgment]
 *   コメント判定ごとの記録（弾く判定・反応する判定。遅延・結果・コメント ID。コメント本文は渡さない）。
 *   cockpit.mjs が標準出力に 1 行書く（合意 §3）。
 * @param {{ warnSec?: number; alertSec?: number }} [options.latencyThresholds]
 *   返事の遅延の合計の「遅い」しきい値（秒・既定 4 / 6・cockpit-glance-redesign.md §9.1）。cockpit.mjs が settings の
 *   `latencyWarnSec` / `latencyAlertSec` から渡す。snapshot の latencyThresholds に載せ、latency の level に使う。
 * @param {{ snapshot: () => any; onChange: (fn: (snapshot: any) => void) => (() => void) }} [options.quotaSource]
 *   残量の正本（./quota.mjs の createQuotaMonitor）。snapshot の quota に載せ、変わったら SSE "quota" と警告を更新する。
 *   未注入なら quota:null。
 * @param {(record: object) => void} [options.onReplyLatency]  1 返事の遅延レコード（数字ときっかけの種類だけ・本文なし）。
 *   cockpit.mjs が標準出力に 1 行書く。
 * @param {number} [options.warningEventTtlMs=WARNING_EVENT_TTL_MS]  一回きりの警告が消えるまで（テスト注入用）。
 * @param {(job: import("../mind/recall-desk.mjs").RecallJob) => Promise<RecallResult>} [options.recallRunner]
 * @param {(job: {resources: import("./venue/task-resources.mjs").VenueTaskAccess; request: string}) => Promise<string|undefined>} [options.localTaskRunner]
 *   ④思い出し役を 1 回走らせる口（記憶の作り直し Wave 3・cockpit.mjs が recall.mjs の runRecall を Codex の頭で渡す）。
 *   未注入なら思い出しの係を作らない（①の目印は捨てる）。
 * @param {(request: { input: string; questions: ReadonlyArray<any> }) => Promise<{ answers: Record<string, any>; latencyMs?: number }>} [options.recallJudge]
 *   「避けるか」判定（テスト注入用）。既定は Decisions API（createDecisionsQuestionsJudge・タイムアウト 5 秒・キーは
 *   decisionsApiKeyProvider で判定ごとに読む）。
 * @param {(event: { phase: string; atMs: number; avoidProbability?: number | null; judgeFailed?: boolean; reason?: string | null; silent?: boolean; failed?: boolean }) => void} [options.onRecallEvent]
 *   思い出しの係の出来事（頼みごとは含めない）。cockpit.mjs がターミナルに 1 行書く。
 * @returns {{
 *   listen: (port?: number) => Promise<string>;
 *   url: () => string;
 *   close: () => Promise<void>;
 *   isListening: () => boolean;
 *   earsStatus: () => string;
 *   streamStatus: () => { phase: string; error: string | null; openedAtMs: number | null; experience: string | null };
 *   directAudioSessionRequired: () => boolean;
 *   directAudioSupportChanged: () => void;
 *   streamOcrEnabled: () => boolean;
 *   venueContext: () => { experience: string; wording: any; teaching: string | null } | null;
 *   venueGeneration: () => number | null;
 *   startStream: (request?: object) => Promise<object>;
 *   endStream: () => Promise<object>;
 *   setMemoryOrganising: (organising: boolean) => void;
 *   broadcastShortTermMemory: (event: import("./startup/short-term-memory.mjs").Diagnostic) => void;
 *   fireState: () => string | null;
 *   setSelfFireEnabled: (enabled: boolean) => boolean;
 *   selfFireStatus: () => { enabled: boolean } | null;
 *   bargeInStatus: () => { enabled: boolean } | null;
 *   ingestChatMessage: (msg: { text?: string; displayName?: string; messageId?: string | null; videoId?: string | null } | null) => void;
 *   broadcastChatStatus: (status: string) => void;
 *   broadcastChatDiagnostic: (info: any) => void;
 *   getTranscript: () => Array<any>;
 * }}
 */
export function createCockpitServer(options = {}) {
  const host = assertLoopbackHost(options.host ?? DEFAULT_COCKPIT_HOST);
  const defaultPort = options.port ?? DEFAULT_COCKPIT_PORT;
  const remoteVenue = options.remoteVenue;
  let remoteStartClaimed = false;
  let remoteStartRunning = false;
  let remoteVcRunning = false;
  const inputFormat = options.inputFormat ?? (process.platform === "win32" ? "dshow" : "");
  const transcriptHistory = options.transcriptHistory ?? DEFAULT_TRANSCRIPT_HISTORY;
  const settings = options.settingsStore ?? createInMemorySettingsStore();
  let ocrEnabled = settings.getStreamOcrEnabled?.() !== false;
  let visionHistorySettings = normalizeVisionHistorySettings(settings.getVisionHistory?.());
  const visionHistory = options.windowCapture?.visionHistory ?? options.visionHistory;
  const windowAudio = options.windowCapture?.windowAudio ?? options.windowAudio;
  // Only process names survive restart. Keep the exact identity for this run.
  function restoreSelection(kind) {
    const processName = settings.getWindowProcess?.(kind);
    return processName ? { processName } : null;
  }
  let streamSelection = restoreSelection("stream");
  let discordSelection = restoreSelection("discord");
  const currentDiscordSelection = () => discordVenueOptions ? discordVenueOptions.selection : discordSelection;

  function readSelection(body) {
    if (body.selection == null) return null;
    const { processName, pid, hwnd, processStartedAt } = body.selection;
    if (!normalizeWindowTitle(body.title) || typeof processName !== "string" ||
        !processName.trim() || processName.length > 512) return false;
    if (pid == null && hwnd == null && processStartedAt == null) return { processName };
    return isWindowTarget(body.selection) ? { processName, pid, hwnd, processStartedAt } : false;
  }
  let visionSourceKey = null;
  let visualIntuitionRevision = Date.now();
  const initialIntuition = settings.getVisualIntuitionSettings?.();
  const visualIntuition = { stream: initialIntuition?.stream !== false, discord: initialIntuition?.discord !== false };
  const voiceIntuition = normalizeVoiceIntuitionSettings(settings.getVoiceIntuitionSettings?.());
  // 設定と状態で同じ版を使う。状態だけが変わるときも版を進める。
  let voiceIntuitionRevision = Date.now();
  const voiceIntuitionStatus = { state: "idle", connected: options.voiceIntuition?.connected === true };
  /** @type {ReturnType<typeof createVoiceIntuitionVenue> | null} */
  let voiceVenue = null;
  let voiceWasThinking = false;

  // 声から考える機会を作ってよいか。Discord は後でつなぐ（人ごとの耳に buildEarPipeline の voice を渡す）。
  function voiceThinking() {
    return !!voiceVenue?.experience && !closed && !killed && venueLifecycle.phase === "open" &&
      venueExperience === streamExperience && voiceIntuition.stream !== "off";
  }

  function setVoiceState(state) {
    if (voiceIntuitionStatus.state === state) return;
    voiceIntuitionStatus.state = state;
    voiceIntuitionRevision = Math.max(Date.now(), voiceIntuitionRevision + 1);
    if (!closed) broadcastState();
  }
  const initialGaze = settings.getScreenGazeSettings?.();
  const screenGaze = { stream: initialGaze?.stream !== false, discord: initialGaze?.discord !== false };
  let screenGazeRevision = Date.now();
  // A manual response or after-busy judgment can outlive window capture.
  // Track its connection even while intuition is OFF or no title is selected.
  /** @type {{generation: number, vc: string | null} | null} */
  let intuitionConversation = null;
  /** @type {{venue: "stream" | "discord", title: string, selection: object | null | undefined} | null} */
  let intuitionSource = null;

  function cancelVisualConversation() {
    // A delayed ordinary response to the previous VC must not address the
    // new one when the old visual inference returns.
    if (visualThinking?.standalone()) speakNow?.reset();
    visualThinking?.cancel();
  }

  function syncVisualIntuition() {
    if (!visualExperience) return;
    const discord = venueExperience?.kind === "discord";
    const venue = discord ? "discord" : "stream";
    const vc = discord ? venueExperience.voiceChannelKey() : null;
    const live = !closed && venueLifecycle.phase === "open" &&
      (!discord || (venueConnectionStatus() === "joined" && vc !== null));
    const generation = venueLifecycle.generation;
    const sameVenue = live && intuitionConversation !== null &&
      intuitionConversation.generation === generation && intuitionConversation.vc === vc;
    if (!sameVenue) {
      if (intuitionConversation) cancelVisualConversation();
      intuitionConversation = live ? { generation, vc } : null;
    }
    const thinking = visualIntuition[venue];
    const gaze = live && !killed && screenGaze[venue] && options.screenGaze?.hasBody() === true;
    const voice = voiceThinking();
    if (voiceWasThinking && !voice) {
      // 切・KILL・場の終了。聞いている途中の声も、声から始まった思考も声にしない。
      voiceVenue?.experience?.cancel();
      visualThinking?.muteVoice();
    }
    voiceWasThinking = voice;
    const title = live && (thinking || gaze || voice)
      ? normalizeWindowTitle(discord ? discordVisionTitle() : visionTargetStatusImpl?.()?.title) : null;
    if (!thinking) visualThinking?.mute({ keepVoice: voice });
    visualExperience.setModes?.({ thinking, gaze, voice });
    // Match visionSourceKey even when two windows have the same title.
    const selection = discord ? currentDiscordSelection() : streamSelection;
    if (intuitionSource) {
      if (sameVenue && intuitionSource.title === title && intuitionSource.selection === selection) return;
      // A window change alone leaves the manual response intact.
      if (sameVenue) visualThinking?.mute({ keepVoice: voice });
      visualExperience.stop();
      intuitionSource = null;
    }
    if (title) {
      intuitionSource = { venue, title, selection };
      visualExperience.setSource(intuitionSource, title);
    }
  }

  function syncVisionHistory() {
    if (!visionHistory) return;
    const discord = venueExperience?.kind === "discord";
    const connection = discord ? venueConnectionStatus() : null;
    const vc = discord ? venueExperience.voiceChannelKey() : null;
    const singleCapture = connection === "disconnected";
    const active = !closed && venueLifecycle.phase === "open" &&
      (!discord || (connection === "joined" && vc !== null) || singleCapture);
    const title = active
      ? (discord ? discordVisionTitle() : visionTargetStatusImpl?.()?.title)
      : null;
    if (!title) {
      if (visionSourceKey) void visionHistory.stop();
      visionSourceKey = null;
      return;
    }
    const fixed = windowAudioSessionRequired(venueExperience?.kind);
    const selection = discord ? currentDiscordSelection() : streamSelection;
    if (visionSourceKey?.generation !== venueLifecycle.generation ||
        visionSourceKey.selection !== selection || visionSourceKey.vc !== vc || visionSourceKey.connection !== connection) {
      visionSourceKey = { generation: venueLifecycle.generation, vc, connection, selection };
    }
    // Disconnected manual Fire already allows a fresh capture. Isolate it
    // from both connections and keep its background sampler off.
    visionHistory.setSource(visionSourceKey, title, singleCapture
      ? { frameCount: 1, intervalMs: visionHistorySettings.intervalMs }
      : visionHistorySettings, fixed);
  }
  // SSE と設定 POST の応答が別の順で届いても、配信設定の新旧を比較できるようにする。
  let streamPrepRevision = Date.now();
  const directAudio = createVenueDirectAudio(settings.getDirectAudioSettings?.(), {
    isSupported: options.directAudio?.isSupported,
    maxDurationMs: options.directAudio?.maxDurationMs
  });
  const initialWindowAudio = settings.getWindowAudioSettings?.();
  const windowAudioPreferences = { stream: initialWindowAudio?.stream === true, discord: initialWindowAudio?.discord === true };
  let combinedAudioRequired = false;
  let directAudioSupported = directAudio.isSupported();
  /** @type {ReturnType<typeof createEarPipeline>["directAudio"] | null} */
  let streamDirectAudio = null;

  function directAudioVenueKind() {
    return !closed && (venueLifecycle.phase === "opening" || venueLifecycle.phase === "open") ? venueExperience?.kind ?? null : null;
  }

  function windowAudioSessionRequired(kind, supported = directAudio.isSupported()) {
    return (kind === "stream" || kind === "discord") && windowAudioPreferences[kind] && supported;
  }

  function syncWindowAudio() {
    if (!windowAudio) return;
    const kind = directAudioVenueKind();
    const discord = kind === "discord";
    const active = kind && venueTranscript && venueLifecycle.phase === "open";
    const channel = discord ? venueExperience.voiceChannelKey() : null;
    const connection = discord ? venueConnectionStatus() : null;
    windowAudio.sync(active ? {
      selection: discord ? currentDiscordSelection() : streamSelection,
      buffer: venueTranscript,
      title: discord ? discordVisionTitle() : visionTargetStatusImpl?.()?.title ?? null,
      live: !discord || (connection === "joined" && channel !== null),
      channel,
      connection,
      fixed: windowAudioSessionRequired(kind)
    } : null);
  }

  function syncDirectAudio() {
    const supported = directAudio.isSupported();
    if (directAudioSupported !== supported) {
      directAudioSupported = supported;
      streamPrepRevision++;
    }
    const kind = directAudioVenueKind();
    const discord = kind === "discord";
    const channel = discord ? venueExperience.voiceChannelKey() : null;
    directAudio.sync(kind, kind && venueTranscript ? {
      kind,
      buffer: venueTranscript,
      source: discord ? venueExperience.directAudio : streamDirectAudio,
      connection: discord && channel !== null ? venueConnectionStatus() : null,
      channel
    } : null, supported);
    const required = directAudio.sessionRequired(kind, supported) || windowAudioSessionRequired(kind, supported);
    if (required !== combinedAudioRequired) {
      combinedAudioRequired = required;
      options.directAudio?.onSessionRequiredChange?.(required);
    }
  }

  function getDirectAudioInput(/** @type {unknown} */ buffer) {
    return directAudio.getInput(buffer, directAudioVenueKind(), syncDirectAudio);
  }

  function getWindowAudioInput(buffer) {
    syncWindowAudio();
    const kind = directAudioVenueKind();
    return windowAudio?.getInput(buffer, !kind || !windowAudioPreferences[kind] ? "disabled" :
      !directAudio.isSupported() ? "unsupported-model" : null, syncWindowAudio);
  }

  function streamOcrEnabled() {
    return ocrEnabled;
  }
  const pipelineFactory = options.pipelineFactory ?? createEarPipeline;
  const enumerateDevicesImpl = options.enumerateDevicesImpl ?? enumerateDevices;
  const nowImpl = options.nowImpl ?? Date.now;
  let lastLongTermRevision = 0;
  let longTermChangePending = false;
  const longTermControl = createLongTermIntuitionControl({
    initial: options.getLongTermIntuitionSettings?.() ?? settings.getLongTermIntuitionSettings?.(),
    now: nowImpl,
    onChange() {
      if (longTermChangePending) return;
      longTermChangePending = true;
      queueMicrotask(() => {
        longTermChangePending = false;
        if (!closed && lastLongTermRevision !== longTermControl.revision()) broadcastState();
      });
    }
  });
  const gameDialogueOcr = options.gameDialogueOcr
    ? createGameDialogueOcrScheduler({
        nowImpl, ...options.gameDialogueOcr,
        ...(options.windowCapture ? { captureImpl: options.windowCapture.captureForOcr } : {})
      })
    : null;

  function syncGameDialogueOcr() {
    if (!gameDialogueOcr) return;
    const buffer = !closed && venueLifecycle.phase === "open" && venueExperience === streamExperience
      ? venueTranscript : null;
    const title = buffer && streamOcrEnabled() ? options.gameDialogueOcr?.getTarget() : null;
    gameDialogueOcr.setSource(buffer, title || null, windowAudioSessionRequired("stream"));
  }
  function syncVisualSources() {
    syncWindowAudio();
    syncVisionHistory();
    syncGameDialogueOcr();
    syncVisualIntuition();
  }

  const onSetChannelUrl = options.onSetChannelUrl;
  const channelStatusImpl = options.channelStatus;
  const onSetVisionTarget = options.onSetVisionTarget;
  const visionTargetStatusImpl = options.visionTargetStatus;
  const listWindowsImpl = options.listWindowsImpl ?? defaultListWindows;
  const listAudioDevicesImpl = options.listAudioDevicesImpl ?? defaultListAudioDevices;
  const onSetAudioDevice = options.onSetAudioDevice;
  const audioDeviceStatusImpl = options.audioDeviceStatus;
  const onSetSelfFireEnabled = options.onSetSelfFireEnabled;
  // S7「視聴者が混ざる」: チャット器官のファクトリ（cockpit.mjs が本番 createLiveChatClient を注入・
  // テストは fake 器官 factory を注入して実ネットに出さない）。未注入なら POST /api/chat/connect は 503。
  const chatClientFactory = options.chatClientFactory;
  const onSetChatSource = options.onSetChatSource;
  const chatSourceStatusImpl = options.chatSourceStatus;
  // S6「会話が続く」自発発火の初期 ON/OFF（既定 OFF）。Domain D が永続トグル（設定/UI）で制御する
  // までは、テスト or 明示指定でのみ ON にする（既定 OFF ＝ 操縦席にトグルが無い間は自発が暴発しない）。
  const selfFireInitialEnabled = options.selfFireInitialEnabled === true;
  // 「朗読と合いの手」barge-in の初期 ON/OFF（**既定 ON**・裁定 1）。selfFireInitialEnabled とは
  // 意図的に非対称（`!== false` = 明示 false のときだけ OFF・未指定/true は ON）。born-disabled
  // （起動時に永続 OFF 値が gate 構築時の enabled へ届く）はこの値を createBargeInGate({ enabled }) へ
  // そのまま渡すことで担保する（構築後の setEnabled 後追いはしない＝起動直後の割り込み窓を作らない）。
  const bargeInInitialEnabled = options.bargeInInitialEnabled !== false;
  const onSetBargeInEnabled = options.onSetBargeInEnabled;
  // 口数モード（wave 計画「口数配線」§2 裁定 A）: 初期値（既定 "normal"）と永続化フック
  // （未注入なら POST /api/verbosity 自体は 503 にならない・onSetSelfFireEnabled と同型の失敗寛容）。
  const verbosityInitialMode = typeof options.verbosityInitialMode === "string" ? options.verbosityInitialMode : "normal";
  const onSetVerbosity = typeof options.onSetVerbosity === "function" ? options.onSetVerbosity : null;
  // 配信の組み直し Domain A: 頭脳切替は「ロールの選択」に替わった（onSetRole・未注入なら POST /api/role は 503・
  // onSetChannelUrl と同型のゲート）。頭の現況（snapshot の brain に載せる・未注入なら null）の正本は cockpit.mjs で、
  // 起動時の現況も brainStatus() が運ぶ（サーバは brain 状態を二重管理しない＝別途 initial 値は受けない）。
  const onSetRole = options.onSetRole;
  const onUpdateRole = typeof options.onUpdateRole === "function" ? options.onUpdateRole : null;
  const onCreateRole = typeof options.onCreateRole === "function" ? options.onCreateRole : null;
  const roleStatusImpl = options.roleStatus;
  const brainStatusImpl = options.brainStatus;
  // Discord モード Domain B: 今のロールの identity は「ロールごとの束」から引く（roleIdentityFn）。これは束を渡さないときの旧い口。
  const legacyRoleIdentity =
    typeof options.currentRoleIdentity === "function" ? options.currentRoleIdentity : null;
  /** 起動時の知らせ（引っ越しの結果など・文字列だけ）。 */
  const startupNotices = Object.freeze(
    Array.isArray(options.notices) ? options.notices.filter((line) => typeof line === "string") : []
  );
  const conversationInstructionHooks = options.conversationInstructionHooks ?? null;
  // 配信間記憶: ON/OFF の永続化フック + 手動「今日を記録」フック + 現況(未注入ならそれぞれ 503/null・
  // onSetBrain/brainStatus と同型)。
  const onMemoryRecord = options.onMemoryRecord;
  const memoryStatusImpl = options.memoryStatus;
  // 圧縮の目安（圧縮を始める大きさ）: 変更フック + 現況（未注入ならそれぞれ 503/null・memory と同型）。
  // 目安の正本は cockpit.mjs の compactor（サーバは二重に持たない）。
  const onSetCompactThresholdTokens = options.onSetCompactThresholdTokens;
  const contextCompactionStatusImpl = options.contextCompactionStatus;
  // Codex の fast（①の速さの段）: 変更フック + 現況（未注入ならそれぞれ 503/null・圧縮の目安と同型）。
  // 設定の正本は cockpit.mjs（サーバは二重に持たない）。
  const onSetCodexFastMode = options.onSetCodexFastMode;
  const codexFastStatusImpl = options.codexFastStatus;
  // 配信の文字起こし設定。場で実際に使う方式は venueSttEngine が持つ。
  /** @type {"whisper" | "elevenlabs" | "parakeet" | "zipformer" | "haas"} */
  let sttEngine = STT_ENGINES.includes(/** @type {any} */ (options.sttEngineInitial))
    ? /** @type {"whisper" | "elevenlabs" | "parakeet" | "zipformer" | "haas"} */ (options.sttEngineInitial)
    : "whisper";
  const localSttModelCheck =
    typeof options.localSttModelCheck === "function" ? options.localSttModelCheck : (engine) => checkLocalSttModel(engine);
  const localSttSettingsProvider =
    typeof options.localSttSettings === "function"
      ? options.localSttSettings
      : () => (options.localSttSettings && typeof options.localSttSettings === "object" ? options.localSttSettings : null);
  const onSetSttEngine = typeof options.onSetSttEngine === "function" ? options.onSetSttEngine : null;
  /** @type {Promise<void> | null} */
  let sttPreferenceSave = null;
  const elevenLabsApiKeyProvider =
    typeof options.elevenLabsApiKeyProvider === "function" ? options.elevenLabsApiKeyProvider : () => loadElevenLabsApiKey();
  const onSttLatency = typeof options.onSttLatency === "function" ? options.onSttLatency : null;
  // 声の方式の選択（声の差し替え Wave 3 Domain E）: 現在の選択（Start のたびに更新）・永続化フック・engine を
  // 用意する口。engine の状態（connecting / up / reconnecting / down）は cockpit.mjs から setVoiceEngineStatus で届く。
  /** @type {"aivis" | "elevenlabs"} */
  let ttsEngine = TTS_ENGINES.includes(/** @type {any} */ (options.ttsEngineInitial))
    ? /** @type {"aivis" | "elevenlabs"} */ (options.ttsEngineInitial)
    : "aivis";
  const onSetTtsEngine = typeof options.onSetTtsEngine === "function" ? options.onSetTtsEngine : null;
  const onPrepareVoiceEngine = typeof options.onPrepareVoiceEngine === "function" ? options.onPrepareVoiceEngine : null;
  /**
   * 今の声の engine の状態（engine = 状態を知らせた engine の種類・まだ無ければ null）。
   * @type {{ engine: string | null; status: "unknown" | "connecting" | "up" | "reconnecting" | "down"; reason: string | null }}
   */
  const voice = { engine: null, status: "unknown", reason: null };
  // Discord モード Domain B: 目の寿命は場の共通の段（startVenueEyes / stopVenueEyes）。旧名（onEarsStarted / onEarsStopped）と
  // 新しい名（onEyesStart / onEyesStop）を同じ時に呼ぶ。
  const onEarsStarted = typeof options.onEarsStarted === "function" ? options.onEarsStarted : null;
  const onEarsStopped = typeof options.onEarsStopped === "function" ? options.onEarsStopped : null;
  const onEyesStart = typeof options.onEyesStart === "function" ? options.onEyesStart : null;
  const onEyesStop = typeof options.onEyesStop === "function" ? options.onEyesStop : null;
  // 場（配信を始める / 終える）の cockpit.mjs 側の口（配信の組み直し Domain D）。耳の Stop で記録する口
  // （旧 onEarsStopping）は無くした: 記憶の最後の保存は「配信を終える」の saveFinal の 1 本だけを通る。
  const streamHooks = options.streamHooks && typeof options.streamHooks === "object" ? options.streamHooks : {};
  /** @param {(() => void) | null} hook */
  const callEarsHook = (hook) => {
    if (!hook) return;
    try {
      hook();
    } catch {
      // 互換フックの失敗で場の操作を止めない。
    }
  };
  // speak-now（話し始めの判定・discussion/ai-cohost/decisions/speak-now/integration.md）: 方式の現在値・
  // 永続化フック・判定エンジン・判定ログの口。
  /** @type {"classic" | "speak-now"} */
  let speakStartMode = options.speakStartModeInitial === "speak-now" ? "speak-now" : "classic";
  const onSetSpeakStartMode = typeof options.onSetSpeakStartMode === "function" ? options.onSetSpeakStartMode : null;
  const speakNowJudge =
    typeof options.speakNowJudge === "function"
      ? options.speakNowJudge
      : createDecisionsJudge({
          apiKeyProvider:
            typeof options.decisionsApiKeyProvider === "function" ? options.decisionsApiKeyProvider : () => loadDecisionsApiKey()
        });
  const onSpeakNowJudgment = typeof options.onSpeakNowJudgment === "function" ? options.onSpeakNowJudgment : null;
  // Discord モード Domain H: 発火の断り・つまみの切り替えの記録の口（cockpit.mjs が session-usage に書く）。
  const onFireRefused = typeof options.onFireRefused === "function" ? options.onFireRefused : null;
  const onControl = typeof options.onControl === "function" ? options.onControl : null;
  const backchannelMinIntervalMs =
    typeof options.backchannelMinIntervalMs === "number" &&
    Number.isFinite(options.backchannelMinIntervalMs) &&
    options.backchannelMinIntervalMs >= 0
      ? options.backchannelMinIntervalMs
      : SPEAK_NOW_BACKCHANNEL_MIN_INTERVAL_MS;
  // コメント判定（discussion/ai-cohost/decisions/comment-react/integration.md）: 弾く判定・反応する判定・
  // 忙しい間のコメントの扱い（あとで拾う / 見逃す）・判定ログの口。
  const commentGuard =
    typeof options.commentGuard === "function"
      ? options.commentGuard
      : createCommentGuard(
          typeof options.decisionsApiKeyProvider === "function" ? { apiKeyProvider: options.decisionsApiKeyProvider } : {}
        );
  const commentReactJudge =
    typeof options.commentReactJudge === "function"
      ? options.commentReactJudge
      : createDecisionsJudge({
          timeoutMs: COMMENT_JUDGE_TIMEOUT_MS,
          apiKeyProvider:
            typeof options.decisionsApiKeyProvider === "function" ? options.decisionsApiKeyProvider : () => loadDecisionsApiKey()
        });
  /** @type {"hold" | "drop"} */
  let commentBusyPolicy = COMMENT_BUSY_POLICIES.includes(/** @type {any} */ (options.commentBusyPolicyInitial))
    ? /** @type {"hold" | "drop"} */ (options.commentBusyPolicyInitial)
    : /** @type {"hold"} */ (DEFAULT_COMMENT_BUSY_POLICY);
  const onSetCommentBusyPolicy = typeof options.onSetCommentBusyPolicy === "function" ? options.onSetCommentBusyPolicy : null;
  const commentHoldMaxAgeMs =
    typeof options.commentHoldMaxAgeMs === "number" && options.commentHoldMaxAgeMs > 0 ? options.commentHoldMaxAgeMs : COMMENT_HOLD_MAX_AGE_MS;
  const commentHoldMaxCount =
    typeof options.commentHoldMaxCount === "number" && options.commentHoldMaxCount >= 1
      ? Math.floor(options.commentHoldMaxCount)
      : COMMENT_HOLD_MAX_COUNT;
  const onCommentJudgment = typeof options.onCommentJudgment === "function" ? options.onCommentJudgment : null;
  // 思い出す流れ（記憶の作り直し Wave 3）: ④を走らせる口・「避けるか」判定・出来事のターミナルの口。
  // Discord モード Domain B: ④を走らせる口はロールごとの束（recall.run）から引く。これは束を渡さないときの旧い口。
  const legacyRecallRunner = typeof options.recallRunner === "function" ? options.recallRunner : null;
  const recallJudge =
    typeof options.recallJudge === "function"
      ? options.recallJudge
      : createDecisionsQuestionsJudge({
          timeoutMs: RECALL_JUDGE_TIMEOUT_MS,
          apiKeyProvider:
            typeof options.decisionsApiKeyProvider === "function" ? options.decisionsApiKeyProvider : () => loadDecisionsApiKey()
        });
  const onRecallEvent = typeof options.onRecallEvent === "function" ? options.onRecallEvent : null;

  // ── ロールの一覧と束（Discord モード Domain B・discord-mode.md §5）──────────────────────────
  //  場は「入っているロールの一覧」を持ち、場が開くとき（始める 1）に一覧ごと固めて閉じるまで同じ一覧を使う（venueRoles）。
  //  閉じている間は渡された一覧（configuredRoles）を読む（ロールのタブで選んだ今のロール）。ロールに依る値（名前・場の口・
  //  声の engine と再生器・④）は一覧の要素（束）から引く。最初の的では長さ 1。束を渡さない呼び出し（今のテスト）は、個別の
  //  口（currentRoleIdentity・streamHooks・onPrepareVoiceEngine・recallRunner）から束を 1 つ作る。
  const legacyRole = Object.freeze({
    identity: legacyRoleIdentity,
    hooks: streamHooks,
    voice: Object.freeze({ prepare: onPrepareVoiceEngine, startResources: null }),
    recall: legacyRecallRunner ? Object.freeze({ run: legacyRecallRunner }) : null
  });
  const rolesOption = options.roles;
  /** 渡されたロールの一覧（関数なら呼んだ時点の一覧・束でない要素は除く）。 @returns {Array<any>} */
  function configuredRoles() {
    if (rolesOption == null) return [legacyRole];
    /** @type {unknown} */
    let list;
    try {
      list = typeof rolesOption === "function" ? rolesOption() : rolesOption;
    } catch {
      list = null;
    }
    return Array.isArray(list) ? list.filter((role) => role != null && typeof role === "object") : [];
  }
  /** 場が開いている間は固めた一覧、閉じている間は渡された一覧。 */
  function venueRoleList() {
    return venueRoles ?? configuredRoles();
  }
  /** 一覧の先頭のロール（最初の的ではただ 1 つのロール）。 */
  function leadRole() {
    return venueRoleList()[0] ?? null;
  }
  /** 先頭のロールの identity の口（無ければ null）。 @returns {(() => any) | null} */
  function roleIdentityFn() {
    const role = leadRole();
    return role && typeof role.identity === "function" ? role.identity : null;
  }
  /** 先頭のロールの identity（口が無ければ undefined）。 */
  function currentRoleIdentity() {
    const fn = roleIdentityFn();
    return fn ? fn() : undefined;
  }
  /**
   * 場を開く口（renewRecords / openSession / connectBody）をロールごとに順に呼ぶ。最初の失敗で止める（`{ ok:false, reason }`
   * を返すか throw したら失敗）。口を引くこと自体が投げたら、想定外の例外としてそのまま投げる（従来の runStreamHook と同じ）。
   * @param {string} name @param {...any} args
   * @returns {Promise<{ ok: true } | { ok: false; reason: string }>}
   */
  async function runRoleHooks(name, ...args) {
    for (const role of venueRoleList()) {
      const hooks = role.hooks;
      if (!hooks || typeof hooks !== "object") continue;
      const hook = /** @type {any} */ (hooks)[name];
      if (typeof hook !== "function") continue;
      try {
        const result = await hook(...args);
        if (result && typeof result === "object" && result.ok === false) {
          return { ok: false, reason: typeof result.reason === "string" && result.reason ? result.reason : `${name} failed` };
        }
      } catch (error) {
        return { ok: false, reason: errMessage(error) };
      }
    }
    return { ok: true };
  }
  /**
   * 場を畳む口（closeSession / closeBody / saveFinal）をロールごとに全部呼ぶ（1 つが失敗しても残りを呼ぶ）。口を引くこと自体が
   * 投げたら、残りを呼んでから最初の例外を投げ直す（想定外の例外・ロールが 1 つなら従来の runStreamHook と同じ）。
   * @param {string} name @param {(hook: Function, role: any) => any} [invoke]
   */
  async function runRoleHooksAll(name, invoke = hook => hook()) {
    /** @type {{ error: unknown } | null} */
    let thrown = null;
    for (const role of venueRoleList()) {
      const hooks = role.hooks;
      if (!hooks || typeof hooks !== "object") continue;
      /** @type {any} */
      let hook;
      try {
        hook = /** @type {any} */ (hooks)[name];
      } catch (error) {
        if (!thrown) thrown = { error };
        continue;
      }
      if (typeof hook !== "function") continue;
      try {
        await invoke(hook, role);
      } catch (error) {
        if (remoteVenue && !thrown) thrown = { error };
        // 畳む口の失敗は握る（従来の runStreamHook と同じ）。
      }
    }
    if (thrown) throw thrown.error;
  }
  /**
   * 声の engine を用意する（始める 6・ロールごと・入口を開く前）。どれかが用意できなければ止める。
   * @param {"aivis" | "elevenlabs"} kind
   * @returns {Promise<{ ok: true } | { ok: false; reason: string }>}
   */
  async function prepareVenueVoices(kind) {
    for (const role of venueRoleList()) {
      const roleVoice = role.voice;
      if (!roleVoice || typeof roleVoice.prepare !== "function") continue;
      /** @type {{ ok: boolean; reason?: string }} */
      let prepared;
      try {
        prepared = await roleVoice.prepare(kind);
      } catch (error) {
        prepared = { ok: false, reason: `声の engine を用意できない（${errMessage(error)}）` };
      }
      if (!prepared || prepared.ok !== true) {
        return { ok: false, reason: (prepared && typeof prepared.reason === "string" && prepared.reason) || "声の engine を用意できない" };
      }
    }
    return { ok: true };
  }
  /** 再生器を起こす（始める 6・ロールごと・待たない・投げても場は止めない）。 */
  function startVenueVoiceResources() {
    for (const role of venueRoleList()) {
      const roleVoice = role.voice;
      if (!roleVoice || typeof roleVoice.startResources !== "function") continue;
      try {
        roleVoice.startResources();
      } catch {
        // 再生器の起動の失敗で場を止めない（最初の Fire で作り直される）。
      }
    }
  }
  /** 先頭のロールに④を走らせる口があるか（思い出しの係を作るか）。 */
  function hasRecallRunner() {
    return configuredRoles().some((role) => role.recall && typeof role.recall.run === "function");
  }
  /**
   * ④思い出し役を先頭のロールの口で走らせる（そのロールの記憶の置き場を読む）。
   * @param {import("../mind/recall-desk.mjs").RecallJob} job
   */
  function prepareLeadRecall(job) {
    const role = leadRole();
    const recall = role && role.recall && typeof role.recall.run === "function" ? role.recall : null;
    if (!recall) return () => Promise.reject(new Error("recall is not available for this role"));
    return recall.prepare?.(job) ?? (() => recall.run(job));
  }

  // 操縦席の作り直し 1 回目（データ側）: 遅延のしきい値・残量の正本・遅延ログの口。
  const latencyThresholds = resolveLatencyThresholds(options.latencyThresholds);
  const quotaSource =
    options.quotaSource && typeof options.quotaSource.snapshot === "function" ? options.quotaSource : null;
  const onReplyLatency = typeof options.onReplyLatency === "function" ? options.onReplyLatency : null;
  const assets = createCockpitAssets(options);
  const sse = createCockpitSse(snapshot);
  const { broadcast } = sse;

  /**
   * 場の耳（Discord モード Domain B: 耳の束 = createEarBundle。配信はマイクの耳 1 本の束）。場が使うのは寿命（dispose）と
   * userSpeaking だけ。入口を開くとき（体験の口）に入り、閉じる段で場が畳む。
   * @type {ReturnType<typeof createEarBundle> | { dispose: () => any; userSpeaking?: () => boolean } | null}
   */
  let pipeline = null;
  /**
   * 会話の正本（Discord モード Domain A・discord-mode.md §3.1）。場が開くとき（openStream）に場が作り、耳には積む口として
   * 渡す。場が閉じるとき（耳を畳んだ直後・始められなかったとき・サーバを閉じるとき）に手放す。サーバで正本を読む所は
   * どれもここを読む（耳が無くても正本はある）。
   * @type {ReturnType<typeof createTranscriptBuffer> | null}
   */
  let venueTranscript = null;
  /** 正本に張った購読（追記 1 本・破棄 1 本）の解除。 @type {Array<() => void>} */
  let venueTranscriptUnsubs = [];
  /** この場で咳払いの落としの「判定なし」を警告したか（場ごとに 1 回・openVenueTranscript で数え直す）。 */
  let coughFilterOffWarned = false;
  /** @type {"stopped" | "starting" | "listening"} */
  let earsState = "stopped";
  /**
   * 外から渡された体験（Discord）の耳を「聞いていない」にしたか（Discord モード Domain I・VC にいない間）。真の間は、聞いているに
   * 戻すとき（earsListening）稼働時間の起点（startedAtMs）を替えない。
   */
  let venueEarsPaused = false;
  /**
   * 場の入口で確定した文字起こしの方式。
   * @type {"whisper" | "elevenlabs" | "parakeet" | "zipformer" | "haas" | null}
   */
  let venueSttEngine = null;
  /** 外から渡された Discord の体験の口（Domain D）。渡されていなければ null（"discord" の始めるは 503 で断る）。 */
  const discordExperience = normalizeVenueExperience(
    "discord",
    options.experiences && typeof options.experiences === "object" ? /** @type {any} */ (options.experiences).discord : null
  );
  /** 今の文字起こしの方式（Discord の場の間は Discord の準備の方式・それ以外は配信の選択）。 */
  function activeSttEngine() {
    return venueSttEngine ?? sttEngine;
  }
  /** @type {string | null} */
  let currentDevice = null;
  /** @type {number | null} */
  let startedAtMs = null;
  let closed = false;
  /**
   * 開いている（開きかけ・閉じかけを含む）場の体験の口（Discord モード Domain B）。閉じている間は null。
   * @type {any}
   */
  let venueExperience = null;
  /** 場の間だけ固めたロールの一覧（始める 1 で固め、閉じたら null）。 @type {ReadonlyArray<any> | null} */
  let venueRoles = null;
  /** @type {{ selfFire: boolean; visionTarget: string | null; selection?: object | null; voicePrepared: boolean; role: import("../roles/role-store.mjs").Role | null } | null} */
  let discordVenueOptions = null;
  const effectiveSelfFire = () => discordVenueOptions?.selfFire ?? fireScheduler?.isEnabled() ?? false;
  const effectiveVerbosity = () => discordVenueOptions?.role?.verbosity ?? fireScheduler?.getVerbosity() ?? "normal";
  /** @param {boolean} enabled */
  function setSelfFireEnabled(enabled) {
    if (!enabled) visualThinking?.mute();
    if (!enabled) longTermVenue?.mute();
    if (discordVenueOptions) discordVenueOptions.selfFire = enabled === true;
    else fireScheduler?.setEnabled(enabled === true);
    return effectiveSelfFire();
  }
  const discordVisionTitle = () => discordVenueOptions
    ? discordVenueOptions.visionTarget
    : discordExperience?.visionTarget?.get() ?? null;
  const venueEyesWanted = () => discordVenueOptions
    ? discordVenueOptions.visionTarget !== null
    : typeof venueExperience?.eyesWanted !== "function" || venueExperience.eyesWanted() === true;
  /**
   * 閉じかけの間に③整理役が走っているか（記憶の整理 Domain C・cockpit.mjs が setMemoryOrganising で知らせる）。snapshot の
   * stream.organising（閉じかけの間だけ true になりうる）。場を閉じたら false に戻す。
   */
  let memoryOrganising = false;
  // S8「キルスイッチ」: キル状態の正本（サーバ側に一つ）。POST /api/kill が設定・snapshot() に露出・
  // fireOrchestrator 生成時（initialKilled）+ 遷移時（kill()/revive()）の両方へ伝播する（domain-b.md §）。
  let killed = false;
  // 頭の会話の圧縮の最中か（broadcastContextCompaction の started → finished / failed・resetContextCompaction で
  // 戻す）。snapshot の compacting に載せ、開き直した操縦席にも「圧縮中」を出す。
  let contextCompacting = false;
  let boundPort = 0;
  // S6「会話が続く」barge-in の機械弁（VAD → 確定 → orchestrator.interrupt）。fireOrchestrator が
  // interrupt を持つときだけ生成する（下の orchestrator 結線で代入・onVadEvent が handle を回す）。
  /** @type {ReturnType<typeof createBargeInGate> | null} */
  let bargeInGate = null;
  // S6「会話が続く」自発発火スケジューラ（VAD/転写 → 自発 3 種判定 → onFireRequest → fire）。
  // fireOrchestrator が fire/getState を持つときだけ生成する（下の orchestrator 結線で代入・
  // onVadEvent と onTranscript が handleVadEvent/handleTranscript を回す）。純ロジックは fire-scheduler
  // 側で fake clock/注入 RNG により全分岐テスト済み（domain-c.md）。
  /** @type {ReturnType<typeof createFireScheduler> | null} */
  let fireScheduler = null;
  /** 発火の予定を作る口（orchestrator 結線のときだけ・配信を始めるたびに作り直す）。 @type {((init: { enabled: boolean; verbosity: string }) => any) | null} */
  let makeFireScheduler = null;
  // speak-now の判定部品（fireScheduler と同じく orchestrator が fire/getState を持つときだけ生成する）。
  /** @type {ReturnType<typeof createSpeakNowController> | null} */
  let speakNow = null;
  /** speak-now の判定部品を作る口（配信を始めるたびに作り直す）。 @type {(() => ReturnType<typeof createSpeakNowController>) | null} */
  let makeSpeakNow = null;
  // コメント反応の判定部品（speakNow と同じく orchestrator が fire/getState を持つときだけ生成する）。
  /** @type {ReturnType<typeof createCommentReactController> | null} */
  let commentReact = null;
  /** コメント反応の判定部品を作る口（配信を始めるたびに作り直す）。 @type {(() => ReturnType<typeof createCommentReactController>) | null} */
  let makeCommentReact = null;
  // 思い出しの係（記憶の作り直し Wave 3・orchestrator が fire/getState を持ち、recallRunner があるときだけ生成する）。
  /** @type {ReturnType<typeof createRecallDesk> | null} */
  let recallDesk = null;
  /** 思い出しの係を作る口（配信を始めるたびに作り直す）。 @type {(() => ReturnType<typeof createRecallDesk>) | null} */
  let makeRecallDesk = null;
  /** @type {ReturnType<typeof createVenueTaskResources> | null} */
  let venueTaskResources = null;
  /** @type {ReturnType<typeof createReflectionWorkspace> | null} */
  let reflectionWorkspace = null;
  /** @type {import("./venue/role-hooks.mjs").FinalReflection | undefined} */
  let completedReflection;
  let reflectionAttempted = false;
  /** @type {object[]} */
  const localTaskResults = [];
  let localResultFirePending = false;
  let localResultDeliveryCount = 0;

  function getActiveVenueTaskResources() {
    return !closed && venueLifecycle.phase === "open" ? venueTaskResources?.access ?? null : null;
  }
  const youtubeComments = createYouTubeComments({
    chatClientFactory, onSetChatSource, chatSourceStatus: chatSourceStatusImpl,
    commentGuard, currentSoulName, isClosed: () => closed,
    getPhase: () => venueLifecycle.phase, getGeneration: () => venueLifecycle.generation,
    discordVenueActive, getTranscript: () => venueTranscript,
    onSchedulerComment: (message) => fireScheduler?.handleChatMessage(message),
    onReactionComment: (message) => commentReact?.handleComment(message),
    toWireEntry, nowImpl, errMessage, handleDiagnostic, reportComment, warnJudgeError,
    broadcast, broadcastState, refreshStateWarnings
  });
  // サーバが呼んだ fire() のうち、まだ Promise が片付いていない数。orchestrator は fire() の受理直後
  // （fireClaimed）から thinking に入るまで getState() が idle のままなので、speak-now の「忙しい」は
  // この数も見る（最小の安全側: 受理の窓も忙しいとみなす）。
  let fireInFlight = 0;
  /** @type {ReturnType<typeof createVisualThinking> | null} */
  let visualThinking = null;
  /** @type {ReturnType<typeof createLongTermVenue> | null} */
  let longTermVenue = null;
  function wakeIntuitions() {
    visualThinking?.wake();
    longTermVenue?.thinking()?.wake();
  }
  function standaloneIntuition() {
    return !!visualThinking?.standalone() || !!longTermVenue?.thinking()?.standalone();
  }
  /** @type {{ fireId?: number, windowSeqs?: number[] } | null} */
  let deferredManualAsk = null;
  // speak-now の相槌の発火がまだ片付いていない間か（backchannel.md §2）。この間に orchestrator が speaking に
  // なったら、それは相槌を喋り始めた時点 = 相槌どうしの歯止めの数え始め（speakNow.markBackchannelSpoken）。
  // fire() は single-flight で、相槌の発火は「忙しくない」ときにしか要求しないので、この間の speaking は
  // その相槌のもの。
  let backchannelFirePending = false;
  // 隙間で手動の圧縮（context-growth-2026-10.md §6）の材料: 配信者が今喋っているか（VAD の speechStart から
  // speechEnd / speechCancel まで）と、喋り終わりの時刻（壁時計）。getQuietGap() が読む。Discord モード Domain B: 喋っているかは
  // 耳の束が耳ごとに覚える（pipeline.userSpeaking() = どれか 1 本でも喋っている）。喋り終わりの時刻は場が持つ。
  /** @type {number | null} */
  let lastSpeechEndAtMs = null;
  /**
   * 配信者の行の文字起こしの遅延（seq → ms・遅延の「文字起こし」区間の材料）。直近だけ持つ。
   * @type {Map<number, number | null>}
   */
  const sttLatencyBySeq = new Map();
  const STT_LATENCY_KEEP = 500;
  // 上の帯の警告（状態で決まるもの・一回きりの出来事）。変わったら SSE "warnings" で一覧ごと流す。
  const warningBoard = createWarningBoard({
    nowImpl,
    eventTtlMs:
      typeof options.warningEventTtlMs === "number" && options.warningEventTtlMs > 0 ? options.warningEventTtlMs : WARNING_EVENT_TTL_MS,
    onChange: (list) => broadcast("warnings", { warnings: list })
  });
  // 配信の組み直し Domain E: 起動時の警告（引っ越しの失敗）。起動の間ずっと出す。
  if (Array.isArray(options.startupWarnings)) {
    options.startupWarnings.forEach((spec, index) => {
      if (spec && typeof spec.kind === "string" && typeof spec.message === "string" && (spec.severity === "warn" || spec.severity === "alert")) {
        warningBoard.setCondition(`startup:${index}:${spec.kind}`, {
          kind: spec.kind,
          severity: spec.severity,
          message: spec.message,
          detail: typeof spec.detail === "string" ? spec.detail : null
        });
      }
    });
  }
  /** @type {(() => void) | null} */
  let quotaUnsub = null;

  const health = {
    /** @type {"up" | "down" | "unknown"} */ whisper: "unknown",
    /** @type {string | null} */ whisperReason: null,
    /** @type {"up" | "down" | "unknown"} */ ffmpeg: "unknown",
    /** @type {string | null} */ ffmpegReason: null,
    // 文字起こし（engine は sttEngine）の状態。whisper は whisper の死活に連動、ElevenLabs は接続状態
    // （connecting / up / reconnecting / down）。耳が止まっている間は unknown。
    /** @type {"up" | "down" | "unknown" | "connecting" | "reconnecting"} */ stt: "unknown",
    /** @type {string | null} */ sttReason: null
  };

  // ── 状態スナップショット ───────────────────────────────────────────

  // Closed venues, disconnected VC and selections awaiting their first picture
  // are waiting. The capture status never exposes the other venue's title.
  let windowCaptureRevision = Date.now();
  let previousCapture;
  function windowCaptureSnapshot() {
    const statusTarget = visionTargetStatusImpl?.() ?? null;
    const visionTarget = statusTarget && streamSelection ? { ...statusTarget, selection: streamSelection } : statusTarget;
    const streamTitle = visionTarget?.title ?? null;
    let discordTitle = null;
    try { discordTitle = discordVisionTitle(); } catch { /* unavailable settings */ }
    const active = !closed && venueLifecycle.phase === "open" && visionSourceKey &&
      visionSourceKey.connection !== "disconnected" ? venueExperience?.kind : null;
    function state(kind, title) {
      if (!normalizeWindowTitle(title)) return { state: "unset" };
      const status = active === kind ? options.windowCapture?.status().state : null;
      return { state: status && status !== "unset" ? status : "waiting" };
    }
    const windowCapture = { stream: state("stream", streamTitle), discord: state("discord", discordTitle) };
    // POST, GET and SSE may reach a client in a different order. Track only the
    // capture fields, including a title change that leaves the state unchanged.
    if (previousCapture && (previousCapture.streamSelection !== streamSelection || previousCapture.streamTitle !== streamTitle ||
        previousCapture.discordTitle !== discordTitle ||
        previousCapture.stream !== windowCapture.stream.state ||
        previousCapture.discord !== windowCapture.discord.state)) {
      windowCaptureRevision = Math.max(Date.now(), windowCaptureRevision + 1);
    }
    previousCapture = { streamSelection, streamTitle, discordTitle, stream: windowCapture.stream.state, discord: windowCapture.discord.state };
    return { visionTarget, windowCapture, windowCaptureRevision };
  }

  function snapshot() {
    syncDirectAudio();
    const bufStats = venueTranscript ? venueTranscript.stats() : { appended: 0, discarded: 0 };
    const rawBrain = typeof brainStatusImpl === "function" ? brainStatusImpl() ?? null : null;
    // currentRoleIdentity is the single current-identity source for every C
    // consumer. Normalize its shape (normalizeModelIdentity); malformed values
    // retain the Cody fallback. 配信の組み直し Domain A: 名前はロールが持ち、頭からは引かない。provider が
    // 無ければ identity は null（画面は中立の題）。When the technical brain status is unavailable, the
    // additive public identity still remains available for the title/header.
    const identityFn = roleIdentityFn();
    const providedIdentity = identityFn ? normalizeModelIdentity(identityFn()) : null;
    const publicIdentity = providedIdentity
      ? { id: providedIdentity.id, displayName: providedIdentity.displayName }
      : null;
    const publicBrain =
      rawBrain && typeof rawBrain === "object"
        ? { ...rawBrain, identity: publicIdentity }
        : publicIdentity
          ? { identity: publicIdentity }
          : null;
    return {
      ears: earsState,
      // 配信の組み直し Domain D: 場の状態（phase = closed / opening / open / closing・error = 直近の始められなかった
      // 理由・openedAtMs = 開いた時刻）。closing の間は記憶の最後の保存を待っている（画面の「記録中」）。
      // 記憶の整理 Domain C: organising = 閉じかけの間に③整理役が走っている（画面の「整理中」・closing のときだけ true）。
      // Discord モード Domain B: experience = 開いている（開きかけ・閉じかけを含む）場の体験の種類（"stream" | "discord"）。
      // 閉じている間は null（どの体験も開いていない）。
      // Discord モード Domain D: connection = Discord の場の接続の状態（"joining" | "joined" | "disconnected"・VENUE_CONNECTION_STATES）。
      // 配信の場・閉じている間は null。Domain I: "outside"（どの VC にもいない・場は開いたまま）と vcName（今いる VC の名前）。
      stream: {
        phase: venueLifecycle.phase,
        ...(venueLifecycle.closeStage ? { closeStage: venueLifecycle.closeStage } : {}),
        error: venueLifecycle.error,
        openedAtMs: venueLifecycle.openedAtMs,
        experience: venueExperienceKind(),
        connection: venueConnectionStatus(),
        // Discord モード Domain I: 今いる VC の名前（Discord の場の間だけ・どこにもいなければ null・Discord の id は載せない）。
        vcName: venueVoiceChannelName(),
        organising: venueLifecycle.phase === "closing" && memoryOrganising
      },
      // Discord モード Domain D: Discord の体験が使えるか（この操縦席に Discord の入口が渡されていれば { available: true }・無ければ null）。
      // 準備の中身（サーバー・チャンネルの id）は snapshot に載せない（GET /api/discord/prep で読む）。
      discord: discordExperience ? { available: true } : null,
      device: currentDevice,
      health: {
        whisper: { status: health.whisper, reason: health.whisperReason },
        ffmpeg: { status: health.ffmpeg, reason: health.ffmpegReason }
      },
      // 操縦席の文字起こし選択: 方式（耳が動いている間は使用中、止まっている間は前回 Start の選択）と状態。
      // ヘッダは場で使用中の方式、配信の準備は保存した配信設定を使う。
      stt: { engine: activeSttEngine(), status: health.stt, reason: health.sttReason },
      streamPrep: { sttEngine, ocrEnabled: streamOcrEnabled(), directAudio: directAudio.preferences(), windowAudio: { ...windowAudioPreferences } },
      streamPrepRevision,
      directAudioSupported,
      // 声の方式（前回 Start の選択・起動直後は記憶の値）と、今の engine の状態（キーは載せない）。
      // 設定の選択肢の復元と、ログのタブの健康 1 行の `tts:` に使う。
      tts: { engine: discordVenueOptions?.role?.voice.engine ?? ttsEngine, status: voice.status, reason: voice.reason },
      appended: bufStats.appended,
      discarded: bufStats.discarded,
      uptimeMs: earsState === "listening" && startedAtMs != null ? Math.max(0, nowImpl() - startedAtMs) : 0,
      transcripts: venueTranscript ? venueTranscript.last(transcriptHistory).map(toWireEntry) : [],
      // S3 追撃 domain-c: Channel の現況（Domain B が redact 済みで返す・未注入なら null）。
      channel: typeof channelStatusImpl === "function" ? (channelStatusImpl() ?? null) : null,
      neutral: neutral?.snapshot() ?? null,
      // S5「目が開く」: 視覚発火の対象ウインドウの現況（未注入なら null）。
      visionHistory: visionHistorySettings,
      visualIntuition: { ...visualIntuition }, visualIntuitionRevision,
      voiceIntuition: { ...voiceIntuition }, voiceIntuitionRevision, voiceIntuitionStatus: { ...voiceIntuitionStatus },
      screenGaze: { ...screenGaze }, screenGazeRevision,
      ...longTermControl.snapshot(),
      ...windowCaptureSnapshot(),
      // S6「会話が続く」: 自発発火の現況（scheduler 未生成 = orchestrator 未注入なら null）。
      selfFire: fireScheduler ? { enabled: effectiveSelfFire() } : null,
      // 「朗読と合いの手」: barge-in トグルの現況（gate 未生成 = orchestrator.interrupt 未対応なら null・
      // selfFire と同型）。
      bargeIn: bargeInGate ? { enabled: bargeInGate.isEnabled() } : null,
      // 口数モードの現況（scheduler 未生成 = orchestrator 未注入なら null・selfFire と同型）。
      verbosity: fireScheduler ? effectiveVerbosity() : null,
      // 話し始めの方式（"classic" | "speak-now"・scheduler 未生成なら null・verbosity と同型）。Discord モード Domain F: Discord の場
      // （開きかけ・開いている・閉じかけ）の間は "speak-now"（ロールの方式を読まない・固定。ロールの保存値は替えない）。
      speakStart: fireScheduler ? effectiveSpeakStartMode() : null,
      // Discord モード Domain F: 話し始めの方式がその場で固定か（true = Discord の場で speak-now に固定・画面は方式を選ばせない /
      // false = 選べる・scheduler 未生成なら null・speakStart と同型）。
      speakStartFixed: fireScheduler ? venueFixesSpeakNow() : null,
      // 忙しい間に届いたコメントの扱い（"hold" = あとで拾う / "drop" = 見逃す・scheduler 未生成なら null・
      // コメント反応の合意 §2）。
      commentBusy: fireScheduler ? commentBusyPolicy : null,
      // S8「キルスイッチ」: キル状態の正本（サーバ側 boolean をそのまま載せる・既定 false・additive）。
      killed: killed,
      // 多頭化 Domain B: 頭脳の現況（頭札 + 資格情報の存在確認・未注入なら null・audioDevice/channel と同型）。
      brain: publicBrain,
      // 配信の組み直し Domain A: ロールの現況（今のロール・選べるロールの一覧・未注入なら null）。
      role: typeof roleStatusImpl === "function" ? (roleStatusImpl() ?? null) : null,
      // 配信の組み直し Domain A: 起動時の知らせ（ロールへの引っ越しの結果・ログのタブに出す）。
      notices: [...startupNotices],
      // 配信間記憶: 記憶の現況（{lastRecordAtMs, recording}・未注入なら null・brain と同型）。
      memory: typeof memoryStatusImpl === "function" ? (memoryStatusImpl() ?? null) : null,
      // S6「会話が続く」: 魂の声の出力デバイスの現況（未注入なら null）。
      audioDevice: typeof audioDeviceStatusImpl === "function" ? (audioDeviceStatusImpl() ?? null) : null,
      // S7「視聴者が混ざる」: チャット器官の現況。source は settings 由来（Connect 前でも入力欄の既定に
      // 復元できる・切断後も残る）。connected/state は live client 由来（未接続なら false/null）。
      chat: youtubeComments.snapshot(),
      // 操縦席の作り直し 1 回目（データ側・cockpit-glance-redesign.md §9）: 残量・警告・遅延のしきい値。
      quota: quotaSource ? quotaSnapshotSafe() : null,
      warnings: warningBoard.list(),
      latencyThresholds: { ...latencyThresholds },
      // 頭の会話の圧縮の最中か（状態のピルの「圧縮中」・既定 false・killed と同じく常に boolean）。
      compacting: contextCompacting,
      // 圧縮の目安（{ thresholdTokens }・設定のロールのタブの下の頭の調整。未注入なら null・memory と同型）。
      compaction: typeof contextCompactionStatusImpl === "function" ? (contextCompactionStatusImpl() ?? null) : null,
      // ①の Codex の頭の fast（{ enabled, applicable, supported }・設定のロールのタブの下の頭の調整。未注入なら null）。
      codexFast: typeof codexFastStatusImpl === "function" ? (codexFastStatusImpl() ?? null) : null
    };
  }

  /**
   * 圧縮の最中かを変える（変わったときだけ SSE "state" で押す）。
   * @param {boolean} next
   */
  function setContextCompacting(next) {
    if (closed || contextCompacting === next) return;
    contextCompacting = next;
    broadcastState();
  }

  /** 残量の今の値（読み口の throw は不明として扱う）。 */
  function quotaSnapshotSafe() {
    try {
      return /** @type {any} */ (quotaSource).snapshot() ?? null;
    } catch {
      return null;
    }
  }

  /**
   * 状態で決まる警告を今の状態から決め直す（死活・チャット・残量が変わるたびに呼ぶ）。直ったものは消える。
   */
  function refreshStateWarnings() {
    if (closed) return;
    // 文字起こし（耳を止めている間は unknown = 警告なし）。
    const sttNow = activeSttEngine();
    const sttLabel = sttNow === "elevenlabs" ? "ElevenLabs" : LOCAL_STT_ENGINE_TITLES[sttNow] ?? "whisper";
    warningBoard.setCondition(
      "stt",
      health.stt === "down"
        ? { kind: "stt-down", severity: "alert", message: "文字起こしが止まっている", detail: health.sttReason, source: sttNow }
        : health.stt === "reconnecting"
          ? { kind: "stt-reconnecting", severity: "warn", message: `文字起こしを繋ぎ直し中（${sttLabel}）`, detail: health.sttReason, source: sttNow }
          : null
    );
    // 声（ElevenLabs のときだけ。AivisSpeech は状態で警告を出さない＝今どおり）。組み立ては文字起こしと同じ。
    warningBoard.setCondition(
      "tts",
      voice.engine === "elevenlabs"
        ? voice.status === "down"
          ? { kind: "tts-down", severity: "alert", message: "声が止まっている（ElevenLabs）", detail: voice.reason, source: voice.engine }
          : voice.status === "reconnecting"
            ? { kind: "tts-reconnecting", severity: "warn", message: "声を繋ぎ直し中（ElevenLabs）", detail: voice.reason, source: voice.engine }
            : null
        : null
    );
    warningBoard.setCondition(
      "mic",
      health.ffmpeg === "down"
        ? { kind: "mic-down", severity: "alert", message: "マイクの取り込みが止まっている", detail: health.ffmpegReason }
        : null
    );
    // チャット（繋いでいる間だけ。自分で切ったら警告なし）。
    const chatState = youtubeComments.getWarningStatus();
    warningBoard.setCondition(
      "chat",
      chatState === "dead"
        ? { kind: "chat-disconnected", severity: "warn", message: "チャットが切れている" }
        : chatState === "retrying"
          ? { kind: "chat-reconnecting", severity: "warn", message: "チャットを繋ぎ直し中" }
          : null
    );
    // 残量（残り 20% 未満・5% 未満は赤）と Codex の使用上限。
    const quota = quotaSource ? quotaSnapshotSafe() : null;
    warningBoard.setCondition("quota-low:codex", quotaLowWarning("Codex", quota?.codex));
    warningBoard.setCondition("quota-low:elevenlabs", quotaLowWarning("ElevenLabs", quota?.elevenlabs));
    warningBoard.setCondition(
      "codex-limited",
      quota?.codex?.limited ? { kind: "codex-limited", severity: "alert", message: "Codex の使用上限に達した", detail: quota.codex.reachedType ?? null } : null
    );
  }

  /**
   * 判定のエラーを一回きりの警告にする（OpenAI の残高切れは別の警告）。detail は本文を含まない文言だけを渡す。
   * @param {"speak-now" | "comment-react" | "comment-guard" | "recall"} source  @param {string | null | undefined} message
   */
  function warnJudgeError(source, message) {
    if (isCreditExhaustedError(message)) {
      warningBoard.pushEvent("openai-credit", {
        kind: "openai-credit",
        severity: "alert",
        message: "OpenAI の残高切れ（判定が止まる）",
        source
      });
      return;
    }
    warningBoard.pushEvent(`judge-error:${source}`, {
      kind: "judge-error",
      severity: "warn",
      message: "判定のエラー",
      detail: typeof message === "string" ? message : null,
      source
    });
  }


  /** 現在状態を丸ごと push（ヘッダ/フッタの権威スナップショット）。状態で決まる警告もここで決め直す。 */
  let lastCaptureState;
  function broadcastState() {
    refreshStateWarnings();
    const value = snapshot();
    lastCaptureState = value.windowCapture;
    lastLongTermRevision = value.longTermIntuitionRevision;
    broadcast("state", value);
  }

  function broadcastCaptureChange() {
    if (closed) return;
    const next = windowCaptureSnapshot().windowCapture;
    if (lastCaptureState?.stream.state !== next.stream.state ||
        lastCaptureState?.discord.state !== next.discord.state) broadcastState();
  }
  // Let synchronous venue/setting changes finish before publishing the new state.
  options.windowCapture?.onChange(() => queueMicrotask(broadcastCaptureChange));

  // ── 死活の反映 ─────────────────────────────────────────────────────

  /**
   * @param {"whisper" | "ffmpeg" | "stt"} which
   * @param {"up" | "down" | "unknown" | "connecting" | "reconnecting"} status
   * @param {string | null} reason
   */
  function setHealth(which, status, reason) {
    const statusKey = which;
    const reasonKey = /** @type {"whisperReason" | "ffmpegReason" | "sttReason"} */ (`${which}Reason`);
    if (health[statusKey] === status && health[reasonKey] === reason) return;
    /** @type {any} */ (health)[statusKey] = status;
    health[reasonKey] = reason;
    broadcastState();
  }

  /**
   * 咳払いの落としの「判定なし」の警告（場ごとに 1 回・Discord で人数ぶんの耳が知らせても 1 回）。利用者が切った・ローカル以外
   * （not-configured / disabled）は警告しない。文言は決まった英語の 1 行（子の理由・sherpa のエラー文・パス・名前・id は入れない）。
   * @param {any} d  診断 audioTaggingOff（reason は ear-pipeline の決まった語）。
   */
  function warnCoughFilterOff(d) {
    const spec = d && typeof d.reason === "string" ? COUGH_FILTER_OFF_WARNINGS[d.reason] : undefined;
    if (!spec || coughFilterOffWarned) return;
    coughFilterOffWarned = true;
    warningBoard.pushEvent(COUGH_FILTER_OFF_WARNING_ID, {
      ...spec,
      source: typeof d.engine === "string" && isLocalSttEngine(d.engine) ? d.engine : null
    });
  }

  /** @param {any} d  pipeline の診断イベント。 */
  function handleDiagnostic(d) {
    if (d?.type === "scribeTurn") {
      try { options.onScribeTurn?.(d); } catch { /* 記録のみ */ }
      return;
    }
    if (d && d.type === "whisperDown") {
      const reason = `whisper-server down (${d.phase ?? "runtime"}; code=${d.code ?? "?"}, signal=${d.signal ?? "?"})`;
      setHealth("whisper", "down", reason);
      // whisper で文字起こし中なら stt も down（ヘッダの `stt: whisper down`）。
      if (activeSttEngine() === "whisper" && earsState !== "stopped") setHealth("stt", "down", reason);
    } else if (d && d.type === "localSttDown") {
      // ローカルの文字起こしの子プロセスが落ちた（whisperDown と同格: stt down = 上の帯の alert「文字起こしが止まっている」）。
      const title = LOCAL_STT_ENGINE_TITLES[d.engine] ?? String(d.engine ?? "local");
      const reason = `${title} の文字起こしの子プロセスが落ちた (code=${d.code ?? "?"}, signal=${d.signal ?? "?"})`;
      if (isLocalSttEngine(activeSttEngine()) && earsState !== "stopped") setHealth("stt", "down", reason);
    } else if (d && d.type === "ffmpegExit" && d.willRestart === false) {
      // willRestart=false = 再起動予算切れ/恒久死（capture の再起動耐性が尽きた）。
      // willRestart=true は capture が自己回復するため up のまま（transient blip）。
      setHealth("ffmpeg", "down", `ffmpeg exited (code=${d.code ?? "?"}, signal=${d.signal ?? "?"})`);
    }
    // 咳払いの落としの判定なし（CED-tiny が無い・読み込めない）は場ごとに 1 回の警告（Start は止めない）。
    if (d && d.type === "audioTaggingOff") warnCoughFilterOff(d);
    // 頭のエラー（発火の失敗）は一回きりの警告にも出す（cockpit-glance-redesign.md §9.2）。
    if (d && d.type === "fireError") {
      warningBoard.pushEvent("brain-error", {
        kind: "brain-error",
        severity: "alert",
        message: "頭のエラー",
        detail: typeof d.message === "string" ? d.message : null
      });
    }
    // 診断そのものも流す（B が任意で表示できる。健康以外は状態を変えない）。
    // startMs/endMs はゴースト行の対象 span（asrFailure が持つ・S2.5 追撃 domain-f）。
    // kind は視覚発火の失敗種別（fireVisionError が持つ・S5「目が開く」・domain-c.md §）。
    // elapsedMs/charsSpoken/totalChars/prefix は barge-in の切断点情報（type:"bargeIn" が持つ・
    // S6「会話が続く」・domain-d.md §）。ページが barge-in マーカー行に切断点を出す。
    // 元々これらを持たない診断型では null になるだけで契約破壊はない（追加フィールド）。
    broadcast("diagnostic", {
      type: d?.type ?? "unknown",
      message: d?.message ?? null,
      reason: d?.reason ?? null,
      startMs: d?.startMs ?? null,
      endMs: d?.endMs ?? null,
      kind: d?.kind ?? null,
      elapsedMs: d?.elapsedMs ?? null,
      charsSpoken: d?.charsSpoken ?? null,
      totalChars: d?.totalChars ?? null,
      prefix: d?.prefix ?? null
    });
  }

  // ── 場の共通の段が体験の入口に渡す口（Discord モード Domain B・discord-mode.md §4.3）────────────────
  //
  //  会話の正本（積む口）・耳ごとの口・場の VAD の口・耳の束。どの体験の入口にも同じものを渡す（耳が N 本でも、同じ正本と
  //  同じ耳ごとの口を各耳に渡せば購読は N 重にならない・Domain A）。

  /**
   * 場の VAD の口（耳の束が耳ごとに「喋っているか」を覚えたあとで渡す）。放送・割り込みの機械弁・発火の予定へ 1 本で回す。
   * @param {any} e
   */
  function handleVenueVad(e) {
    neutral?.refreshParticipation();
    if (e && (e.type === "speechEnd" || e.type === "speechCancel")) lastSpeechEndAtMs = nowImpl();
    if (e?.type === "speechEnd" || e?.type === "speechCancel") wakeIntuitions();
    broadcast("vad", {
      type: e.type,
      tMs: e.tMs,
      startMs: e.startMs ?? null,
      endMs: e.endMs ?? null,
      durationMs: e.durationMs ?? null,
      reason: e.reason ?? null
    });
    // S6 barge-in: SSE 放送と**並んで**機械弁へ回す（結線は薄く・核心は純部品側）。
    // speechStart→Nms 内に speechCancel が来なければ確定→orchestrator.interrupt で声を止める。
    if (bargeInGate) bargeInGate.handle(e);
    // S6 自発発火: VAD を発火スケジューラへも回す（区切り応答の無音待ち・沈黙の活動リセット）。
    if (fireScheduler) fireScheduler.handleVadEvent(e);
    voiceVenue?.speech(e);
  }

  /**
   * 耳ごとの口（Discord モード Domain A）: その耳が積んだ行だけが、遅延と audioCtx を添えてここへ来る（放送・遅延のログ・
   * 遅延の材料）。engine = その耳の文字起こしの方式（遅延のログに載せる）。
   * @param {string} engine
   * @returns {(entry: any, meta: any) => void}
   */
  function makeEarTranscriptMouth(engine) {
    return (entry, meta) => {
      // soul / viewer の行はここでは放送しない（守りとして残す。soul の正経路は orchestrator の onSoulTranscript →
      // broadcastSoulTranscript の 1 本、viewer 行の放送は取り込み経路（ingestChatMessage）が 1 本で担う。自前の正本の耳や
      // 偽の耳が正本のすべての行でここを呼んでも二重に放送しない・S3 追撃 domain-c / S7 で接地した二重放送の断ち）。
      if (/** @type {any} */ (entry).speaker === "soul" || /** @type {any} */ (entry).speaker === "viewer") return;
      // 文字起こしの遅延は画面に出さず（合意 §4.2）、数字だけをログの口へ（本文は渡さない）。
      if (onSttLatency) {
        const latency = meta && typeof meta.latencyMs === "number" && Number.isFinite(meta.latencyMs) ? meta.latencyMs : null;
        try {
          onSttLatency({ engine, latencyMs: latency });
        } catch {
          // ログの失敗で耳を止めない。
        }
      }
      // 遅延の「文字起こし」区間の材料（この行がきっかけで喋ったときに使う・直近だけ持つ）。
      if (typeof (/** @type {any} */ (entry).seq) === "number") {
        const ms = meta && typeof meta.latencyMs === "number" && Number.isFinite(meta.latencyMs) ? meta.latencyMs : null;
        sttLatencyBySeq.set(/** @type {any} */ (entry).seq, ms);
        if (sttLatencyBySeq.size > STT_LATENCY_KEEP) sttLatencyBySeq.delete(sttLatencyBySeq.keys().next().value);
      }
      const stats = venueTranscript ? venueTranscript.stats() : { appended: 0, discarded: 0 };
      broadcast("transcript", {
        ...toWireEntry(entry),
        latencyMs: meta?.latencyMs ?? null,
        audioCtx: meta?.audioCtx ?? null,
        appended: stats.appended,
        discarded: stats.discarded
      });
    };
  }

  /** 体験の入口に渡す場の口（入口を開くときに 1 回作る）。 */
  function venueEntranceContext() {
    const isVenueOpen = venueOpenGate();
    return Object.freeze({
      isVenueOpen,
      // 会話の正本（積む口）。場が作ったもの（開く段の 4）。
      transcriptBuffer: venueTranscript,
      /** @param {{ engine?: string }} [info] */
      earTranscriptMouth: (info = {}) => makeEarTranscriptMouth(typeof info.engine === "string" ? info.engine : sttEngine),
      onVadEvent: handleVenueVad,
      createEars: () => createEarBundle({ onVadEvent: handleVenueVad }),
      onDiagnostic: handleDiagnostic,
      roles: venueRoles ?? [],
      // Discord モード Domain D: 外から渡された体験（Discord）が人ごとの耳を作る口と、耳の状態を場に知らせる口。
      ...venueEarsControl,
      voiceLinkDetached() {
        if (isVenueOpen() !== true) return;
        longTermVenue?.sync();
        syncDirectAudio();
        syncVisualSources();
      },
      // Discord モード Domain J: 出来事の合図はこの場（開いた世代）のものだけを受ける（前の場の体験から遅れて届いた合図を、
      // 次の場の control・正本に混ぜない）。
      vcEvent: venueVcEventMouth(venueLifecycle.generation),
      createEar: createVenueEar
    });
  }

  // ── 外から渡された体験（Discord）の耳の口（Discord モード Domain D・discord-mode.md §6.2・§6.3）────────────────
  //
  //  配信の入口は耳の状態（snapshot の ears・health・stt）をサーバの中で直に替える。外から渡された体験はサーバの変数に触れない
  //  ので、同じ替え方をこの口で頼む。どれも配信の入口からは呼ばない（配信のふるまいは変わらない）。
  //   - prepareEars(engine): 下見。文字起こしの方式を場の間だけ覚え（activeSttEngine）、耳を「起こしている途中」にし、キーと
  //     モデルを確かめる（配信の下見と同じ beginEarsStarting / checkEarEngine）。`{ ok:true, earPlan }` か `{ ok:false, reason }`。
  //   - stopEars(): 耳の状態を Stopped に戻し、場の間の方式を手放す（冪等・変わったときだけ放送）。
  //   - earsListening(): 入口が開いた（VC に入った）。耳は聞いている状態（人ごとの耳は話し始めたときに束ねる）。
  //   - earStarted(engine) / earFailed(engine, reason): 人ごとの耳が起きた・起きなかった（whisper / stt の死活）。
  //   - changed(): 体験の口の状態（接続の状態など）が変わった（snapshot を放送し直す）。
  //   - createEar(spec): 人ごとの耳を作る（buildEarPipeline・配信の耳と同じ組み立て）。束ねる・起こすのは体験の側。

  /**
   * @param {string} engine
   * @returns {{ ok: true; earPlan: { engine: string; elevenLabs: any; localStt: any } } | { ok: false; reason: string }}
   */
  function prepareVenueEars(engine) {
    if (!STT_ENGINES.includes(/** @type {any} */ (engine))) return { ok: false, reason: "文字起こしの方式が使えない" };
    venueSttEngine = /** @type {any} */ (engine);
    beginEarsStarting(engine);
    const checked = checkEarEngine(engine);
    if (!checked.ok) return checked;
    return { ok: true, earPlan: Object.freeze({ engine, elevenLabs: checked.elevenLabs, localStt: checked.localStt }) };
  }

  /** 耳の状態を Stopped に戻す（冪等・変わったときだけ放送）。 */
  function stopVenueEars() {
    const changed =
      earsState !== "stopped" ||
      venueSttEngine !== null ||
      health.stt !== "unknown" ||
      health.whisper !== "unknown" ||
      health.ffmpeg !== "unknown";
    earsState = "stopped";
    startedAtMs = null;
    venueSttEngine = null;
    venueEarsPaused = false;
    health.whisper = "unknown";
    health.whisperReason = null;
    health.ffmpeg = "unknown";
    health.ffmpegReason = null;
    health.stt = "unknown";
    health.sttReason = null;
    if (changed && !closed) broadcastState();
  }

  /**
   * 耳を「聞いていない」にする（Discord モード Domain I・どの VC にもいない間）。stopEars と違い、場の間の文字起こしの方式
   * （venueSttEngine）と稼働時間の起点（startedAtMs）は消さない。人の耳はもう束に無いので whisper / stt の死活は unknown に戻す。
   * 冪等（変わったときだけ放送）。
   */
  function pauseVenueEars() {
    const changed = earsState !== "stopped" || health.stt !== "unknown" || health.whisper !== "unknown";
    earsState = "stopped";
    venueEarsPaused = true;
    health.whisper = "unknown";
    health.whisperReason = null;
    health.stt = "unknown";
    health.sttReason = null;
    if (changed && !closed) broadcastState();
  }

  /** 入口が開いた（耳は聞いている）。マイクは無いので ffmpeg は unknown のまま。VC に入り直したときは稼働時間の起点を替えない。 */
  function markVenueEarsListening() {
    earsState = "listening";
    if (!(venueEarsPaused && startedAtMs != null)) startedAtMs = nowImpl();
    venueEarsPaused = false;
    health.stt = "up";
    health.sttReason = null;
    if (!closed) broadcastState();
  }

  /** @param {string} engine */
  function reportVenueEarStarted(engine) {
    if (earsState === "stopped" || closed) return;
    if (engine === "whisper" && health.whisper !== "up") setHealth("whisper", "up", null);
  }

  /** @param {string} engine @param {string} reason */
  function reportVenueEarFailed(engine, reason) {
    if (earsState === "stopped" || closed) return;
    if (engine === "whisper") setHealth("whisper", "down", reason);
    setHealth("stt", "down", reason);
  }

  /** 外から渡された体験の口の状態が変わった（snapshot を放送し直す）。 */
  function venueExperienceChanged() {
    longTermVenue?.sync();
    syncDirectAudio();
    syncVisualSources();
    if (!closed) broadcastState();
    deliverLocalTaskResult();
  }

  /**
   * VC から抜けた瞬間に鳴っている返事を止める（Discord モード Domain I・§13.3「黙って待つ」）。割り込み（barge-in）と同じ切り方
   * （声を止め・どこまで声に出たかを soul の行に残す）。話していなければ何もしない（interrupt は冪等）。待たない・投げない。
   */
  function hushVenueVoice() {
    if (!fireOrchestrator || typeof (/** @type {any} */ (fireOrchestrator).interrupt) !== "function") return;
    try {
      void Promise.resolve(/** @type {any} */ (fireOrchestrator).interrupt()).catch(() => {});
    } catch {
      // best-effort（抜ける道を止めない）。
    }
  }

  /** VC の出来事のうち、session-usage の control に残す種類（session-usage-log.mjs の USAGE_CONTROL_KINDS と同じ名前）。 */
  const VC_EVENT_CONTROLS = new Set(["vc-join", "vc-leave", "vc-move", "vc-moved", "vc-kicked", "vc-disconnect"]);

  /**
   * 体験から届いた VC の出来事の合図（Discord モード Domain I・§13.2・§13.3）。`{ kind, channelName?, fromChannelName?, name?, via? }`
   * （id は来ない）。control の記録（種類だけ・VC の名前・人の名前は渡さない）を書き、会話の正本に出来事の行を足す
   * （Domain J・§13.5）。人の出入り（person-join / person-leave）とつながり直し（vc-reconnect）は control には書かない
   * （行にはする）。
   * @param {any} event
   */
  function noteVenueVcEvent(event) {
    const kind = event && typeof event.kind === "string" ? event.kind : null;
    if (kind && VC_EVENT_CONTROLS.has(kind)) reportControl({ control: kind });
    appendVenueEventLine(event);
  }

  /**
   * 開いた世代に結んだ出来事の合図の口（Discord モード Domain J）。世代が替わったあと（場を閉じて次の場を開いた）に届いた合図は
   * 捨てる（control にも正本にも書かない）。
   * @param {number} generation
   * @returns {(event: any) => void}
   */
  function venueVcEventMouth(generation) {
    return (event) => {
      if (generation !== venueLifecycle.generation) return;
      noteVenueVcEvent(event);
    };
  }

  /**
   * 出来事の行を会話の正本に足して放送する（Discord モード Domain J・§13.5）。場が開いている間（入口を開く途中の「入った」を含めて
   * 開きかけ・開いている）だけ。閉じかけ・閉じたあと・開いていないときに遅れて届いた合図は足さない（閉じる段で写しを取ったあとの
   * 行を作らない・次の場に前の場の出来事を混ぜない）。行は判定・発火の予定に回らない（openVenueTranscript の購読が出来事の行を
   * 飛ばす）。名前は本文の中にだけ入る（ログ・session-usage には書かない）。失敗しても入口を止めない。
   * @param {any} event
   */
  function appendVenueEventLine(event) {
    if (closed || (venueLifecycle.phase !== "open" && venueLifecycle.phase !== "opening")) return;
    const buffer = venueTranscript;
    if (!buffer) return;
    try {
      const text = venueEventLineText(event, { soulName: currentSoulName() });
      if (text == null) return;
      const result = buffer.append({ startMs: 0, endMs: 0, text, speaker: EVENT_SPEAKER });
      if (!result.appended || !result.entry) return;
      const stats = buffer.stats();
      broadcast("transcript", { ...toWireEntry(result.entry), appended: stats.appended, discarded: stats.discarded });
    } catch {
      // best-effort（出来事の行の失敗で入口の操作を止めない）。
    }
  }

  /**
   * 人ごとの耳を作る（束ねる・起こすのは体験の側）。
   * @param {{ earPlan: any; ears: any; key: string; captureFactory?: any; transcriptBuffer: any; segmenter?: object; whisperPortOffset?: number }} spec
   */
  function createVenueEar(spec) {
    if (!spec || !spec.earPlan || !spec.ears || typeof spec.key !== "string") throw new TypeError("createEar: invalid ear spec");
    return buildEarPipeline({
      earPlan: spec.earPlan,
      ears: spec.ears,
      key: spec.key,
      captureFactory: spec.captureFactory,
      segmenter: spec.segmenter,
      whisperPortOffset: spec.whisperPortOffset,
      transcriptBuffer: spec.transcriptBuffer ?? venueTranscript,
      onTranscript: makeEarTranscriptMouth(spec.earPlan.engine),
      onDiagnostic: handleDiagnostic
    });
  }

  /** 体験の口に渡す耳の状態の口（どの入口でも同じもの）。 */
  const venueEarsControl = Object.freeze({
    prepareEars: prepareVenueEars,
    stopEars: stopVenueEars,
    earsListening: markVenueEarsListening,
    earStarted: reportVenueEarStarted,
    earFailed: reportVenueEarFailed,
    changed: venueExperienceChanged,
    // Discord モード Domain I: 耳を「聞いていない」に・鳴っている返事を止める・VC の出来事の合図。
    pauseEars: pauseVenueEars,
    hushVoice: hushVenueVoice,
    vcEvent: noteVenueVcEvent
  });

  /** 下見・取りやめ・閉じる口に渡す場の口（ロールの一覧と耳の状態の口）。 */
  function venueControlContext() {
    return Object.freeze({ roles: venueRoles ?? [], ...venueEarsControl });
  }

  // ── 配信の体験の口（"stream"・Discord モード Domain B・discord-mode.md §4.3 の表の「配信」の列）──────────────
  //
  //  入口 = マイクの耳 1 本（場の正本に積む・耳の束の 1 本）。開いたあと = YouTube を後ろでつなぐ。断りの文面 = 配信の文面。
  //  旧 startEars / stopEars の中身をそのまま持つ（開く順・失敗のふるまい・閉じる順は変えない）: 下見（マイク・文字起こしと
  //  声の方式の選択と記憶・Starting の放送・文字起こしのキーとモデルの確かめ）→（場の共通の段: 声の engine の用意）→ 耳を
  //  起こす →（場の共通の段: 再生器・目）。

  /**
   * 配信の入口の下見（始める 5 の前半・声の engine の用意より前）。
   * @param {{ device?: string | null; sttEngine?: any; ttsEngine?: any }} request
   * @returns {Promise<{ ok: true; voiceKind: "aivis" | "elevenlabs"; plan: any } | { ok: false; reason: string }>}
   */
  async function prepareStreamEntrance(request = {}) {
    const deviceRaw = request.device ?? null;
    const engineChoice = request.sttEngine ?? undefined;
    const ttsChoice = request.ttsEngine ?? undefined;
    const device = normalizeDevice(deviceRaw ?? undefined, inputFormat) ?? null;
    currentDevice = deviceRaw ?? null;
    try {
      await settings.setLastDevice(currentDevice);
    } catch {
      // 永続化失敗は起動を止めない（B の file-backed 実体の I/O 失敗を握る）。
    }

    // 設定変更の保存中に始めた場合も、その結果を読んでから認識器を選ぶ。
    await sttPreferenceSave?.catch(() => {});
    // 旧 start API の sttEngine 指定も引き続き設定へ反映する。
    if (engineChoice && engineChoice !== sttEngine) {
      sttEngine = engineChoice;
      streamPrepRevision++;
    }
    const engine = sttEngine;
    if (onSetSttEngine) {
      try {
        await onSetSttEngine(engine);
      } catch {
        // 永続化失敗は起動を止めない（setLastDevice と同型）。
      }
    }
    // 声の方式（今のロールの声・applyRoleResult が揃える）。「配信を始める」ごとに記憶する（失敗寛容）。
    if (ttsChoice) ttsEngine = ttsChoice;
    const voiceKind = ttsEngine;
    if (onSetTtsEngine) {
      try {
        await onSetTtsEngine(voiceKind);
      } catch {
        // 永続化失敗は起動を止めない。
      }
    }

    venueSttEngine = engine;
    beginEarsStarting(engine);
    const checked = checkEarEngine(engine);
    if (!checked.ok) return checked;
    const { elevenLabs, localStt } = checked;
    return { ok: true, voiceKind, plan: { device, engine, elevenLabs, localStt } };
  }

  /**
   * 耳の状態を「起こしている途中」にして放送する（配信と Discord の下見の共通・Discord モード Domain D で配信の下見から出した）。
   * @param {string} engine
   */
  function beginEarsStarting(engine) {
    earsState = "starting";
    health.whisper = "unknown";
    health.whisperReason = null;
    health.ffmpeg = "unknown";
    health.ffmpegReason = null;
    health.stt = engine === "elevenlabs" ? "connecting" : "unknown";
    health.sttReason = null;
    // Start 押下直後からヘッダを「Starting」にする（whisper のモデル読み込み待ち等の間も Stopped のまま
    // にならないように・合意 §2 範囲 3）。
    broadcastState();
  }

  /**
   * 文字起こしのキー・モデルを確かめる（配信と Discord の下見の共通・Discord モード Domain D で配信の下見から出した）。
   * 揃っていなければ耳の状態を Stopped・stt down（理由つき）にして放送し `{ ok:false, reason }`。
   * @param {string} engine
   * @returns {{ ok: true; elevenLabs: { engine: "elevenlabs"; apiKey: string } | null; localStt: { engine: "parakeet" | "zipformer"; local: object | null } | null } | { ok: false; reason: string }}
   */
  function checkEarEngine(engine) {
    /** @type {{ engine: "elevenlabs"; apiKey: string } | null} */
    let elevenLabs = null;
    if (engine === "elevenlabs") {
      // キーは Start ごとにコード内で読む（process.env に入れない）。無ければ Start 失敗（理由はキーを含まない）。
      /** @type {{ ok: boolean; apiKey?: string; reason?: string }} */
      let key;
      try {
        key = elevenLabsApiKeyProvider();
      } catch {
        key = { ok: false };
      }
      if (!key || !key.ok || typeof key.apiKey !== "string" || key.apiKey.length === 0) {
        const reason = (key && key.reason) || "ElevenLabs のキーが見つからない";
        earsState = "stopped";
        startedAtMs = null;
        health.stt = "down";
        health.sttReason = reason;
        broadcastState();
        return { ok: false, reason };
      }
      elevenLabs = { engine: "elevenlabs", apiKey: key.apiKey };
    }

    // ローカルの文字起こし（parakeet / zipformer）: モデルが揃っていなければ Start 失敗（キー切れと同じ流儀・
    // 勝手に取得しない）。設定（スレッド数・余白・hotwords）は Start ごとに読む（次の Start から効く）。
    /** @type {{ engine: "parakeet" | "zipformer"; local: object | null } | null} */
    let localStt = null;
    if (isLocalSttEngine(engine)) {
      /** @type {{ ok: boolean; reason?: string }} */
      let check;
      try {
        check = localSttModelCheck(engine);
      } catch (error) {
        check = { ok: false, reason: `モデルを確かめられない（${errMessage(error)}）` };
      }
      if (!check || check.ok !== true) {
        const reason = (check && typeof check.reason === "string" && check.reason) || `${LOCAL_STT_ENGINE_TITLES[engine]} のモデルが見つからない`;
        earsState = "stopped";
        startedAtMs = null;
        health.stt = "down";
        health.sttReason = reason;
        broadcastState();
        return { ok: false, reason };
      }
      /** @type {object | null} */
      let local = null;
      try {
        local = localSttSettingsProvider() ?? null;
      } catch {
        local = null; // 読めなければ既定（pipeline 側で正規化）。
      }
      localStt = { engine, local };
    }
    return { ok: true, elevenLabs, localStt };
  }

  /**
   * 下見のあとで開かないと決まったとき（声の engine を用意できなかった）。耳の状態を Stopped に戻す（放送は場の段がまとめて 1 回）。
   */
  function abortStreamEntrance() {
    earsState = "stopped";
    startedAtMs = null;
    health.stt = "unknown";
    health.sttReason = null;
  }

  const haasPools = new WeakMap();

  /**
   * 耳を 1 本作る（配信のマイクの耳と Discord の人ごとの耳の共通の組み立て・Discord モード Domain D で配信の入口から出した）。
   * whisper / ElevenLabs / ローカルの選び分け・whisper の名前の手がかり・ElevenLabs の状態を stt の死活へ・場の正本（積む口）と
   * 耳ごとの口。配信の耳の options の形は今のまま（Discord だけが captureFactory・区切りの上書き・whisper の口の番号を足す）。
   * @param {{
   *   earPlan: { engine: string; elevenLabs: any; localStt: any };
   *   ears: ReturnType<typeof createEarBundle>;
   *   key: string;
   *   capture?: object;
   *   captureFactory?: (opts: any) => any;
   *   segmenter?: object;
   *   whisperPortOffset?: number;
   *   voice?: { speakerId: string; venue: "stream" | "discord" };
   *   transcriptBuffer: any;
   *   onTranscript: (entry: any, meta: any) => void;
   *   onDiagnostic: (d: any) => void;
   * }} spec
   */
  function buildEarPipeline(spec) {
    const { engine, elevenLabs, localStt } = spec.earPlan;
    const ears = spec.ears;
    const baseOptions = options.pipelineOptions ?? {};
    let haasPool;
    if (engine === "haas") {
      haasPool = haasPools.get(ears);
      if (!haasPool) {
        haasPool = createHaasSttPool(baseOptions.localSttFactory);
        haasPools.set(ears, haasPool);
      }
    }
    // Resolve the Whisper lexical-bias prompt at request time. The injected
    // provider observes cockpit.mjs の今のロール, so switching roles does not
    // require restarting the ear pipeline. 手がかりが空なら渡さない。
    const whisperOptions = {
      ...(/** @type {any} */ (baseOptions).whisper ?? {})
    };
    // Discord の人ごとの耳（whisper）: 2 人目からは whisper-server の口の番号をずらす（同じ口を取り合わない）。
    if (typeof spec.whisperPortOffset === "number" && Number.isInteger(spec.whisperPortOffset) && spec.whisperPortOffset > 0) {
      whisperOptions.port = (typeof whisperOptions.port === "number" ? whisperOptions.port : DEFAULT_WHISPER_PORT) + spec.whisperPortOffset;
    }
    const identityFn = roleIdentityFn();
    if (identityFn) {
      whisperOptions.promptProvider = () => {
        const identity = identityFn();
        return identity && typeof identity.whisperPrompt === "string" && identity.whisperPrompt.length > 0
          ? identity.whisperPrompt
          : undefined;
      };
    }
    return pipelineFactory({
      ...baseOptions,
      ...(haasPool ? { localSttFactory: haasPool } : {}),
      whisper: whisperOptions,
      // ElevenLabs のときだけ stt を渡す（whisper は pipeline の既定＝従来と同じ options 形）。
      ...(elevenLabs ? { stt: { ...(/** @type {any} */ (baseOptions).stt ?? {}), ...elevenLabs } } : {}),
      // ローカルのときは engine と設定（stt.local）を渡す（pipelineOptions.stt.local があればその上に重ねる）。
      ...(localStt
        ? {
            stt: {
              ...(/** @type {any} */ (baseOptions).stt ?? {}),
              engine: localStt.engine,
              local: { ...(/** @type {any} */ (baseOptions).stt?.local ?? {}), ...(localStt.local ?? {}) }
            }
          }
        : {}),
      // Discord の耳だけ: 区切りの上書き（短すぎる発話を捨てる・discord-mode.md §6.4 の 3）。
      ...(spec.segmenter ? { segmenter: { ...(/** @type {any} */ (baseOptions).segmenter ?? {}), ...spec.segmenter } } : {}),
      onSttStatus: (status, info) => {
        if (pipeline !== ears) return; // 畳んだ後・別の Start の通知は無視。
        setHealth("stt", /** @type {any} */ (status), info && info.reason ? info.reason : null);
      },
      capture: spec.capture ?? { ...(/** @type {any} */ (baseOptions).capture ?? {}) },
      // Discord の耳だけ: 音の入口（ffmpeg の代わりに人ごとの音を流す口）。
      ...(spec.captureFactory ? { captureFactory: spec.captureFactory } : {}),
      onVadEvent: ears.vadMouth(spec.key),
      // 声の直観: その耳で話す人の「いつもの声」から外れた瞬間に印を付ける。
      ...(spec.voice && voiceVenue ? { voice: voiceVenue.earOptions(ears, spec.voice) } : {}),
      transcriptBuffer: spec.transcriptBuffer,
      onTranscript: spec.onTranscript,
      // 咳・空・失敗で言葉が積まれなかったときも、文字を待っていた直観を起こす。
      onTranscriptionIdle: wakeIntuitions,
      onDiagnostic: spec.onDiagnostic
    });
  }

  /**
   * 配信の入口を開く（始める 5 の後半）: マイクの耳を 1 本作り、耳の束に束ねて起こす。耳には場の正本（積む口）と耳ごとの口を
   * 渡す。正本が無ければ開かない（場の段の順の誤りを耳の自前の正本で隠さない）。
   * @param {{ device: string | null; engine: any; elevenLabs: any; localStt: any }} plan
   * @param {ReturnType<typeof venueEntranceContext>} venue
   * @returns {Promise<{ ok: true; ears: ReturnType<typeof createEarBundle> } | { ok: false; reason: string }>}
   */
  async function openStreamEntrance(plan, venue) {
    if (!venue || !venue.transcriptBuffer) {
      abortStreamEntrance();
      return { ok: false, reason: "会話の正本が無い（耳を開けない）" };
    }
    const { device, engine, elevenLabs, localStt } = plan;
    const baseOptions = options.pipelineOptions ?? {};
    // 耳の束（配信はマイクの耳 1 本）。VAD は束が「喋っているか」を覚えてから場の VAD の口へ渡す。
    const ears = venue.createEars();
    const p = buildEarPipeline({
      earPlan: { engine, elevenLabs, localStt },
      ears,
      key: STREAM_EAR_KEY,
      voice: { speakerId: LOCAL_SPEAKER_ID, venue: "stream" },
      capture: {
        ...(/** @type {any} */ (baseOptions).capture ?? {}),
        ...(device != null ? { device } : {}),
        ...(inputFormat ? { inputFormat } : {})
      },
      // 会話の正本は場のもの（Discord モード Domain A）。耳は積むだけで、正本に購読を張らない（場が 1 回だけ張る:
      // openVenueTranscript。発火の予定と speak-now へ回すのはそちら）。
      transcriptBuffer: venue.transcriptBuffer,
      // 耳ごとの口: この耳が積んだ行だけが、遅延と audioCtx を添えてここへ来る（放送・遅延のログ・遅延の材料）。
      onTranscript: venue.earTranscriptMouth({ engine }),
      onDiagnostic: venue.onDiagnostic
    });
    ears.add(STREAM_EAR_KEY, /** @type {any} */ (p));

    pipeline = ears;
    streamDirectAudio = p.directAudio ?? null;
    syncDirectAudio();
    try {
      await ears.start();
    } catch (error) {
      // start 失敗（whisper spawn 失敗等）: pipeline は自身で dispose 済み。状態を畳む（正本は場が手放す）。
      pipeline = null;
      voiceVenue?.close();
      streamDirectAudio = null;
      syncDirectAudio();
      earsState = "stopped";
      startedAtMs = null;
      const reason = `ears failed to start: ${errMessage(error)}`;
      if (engine === "whisper") {
        health.stt = "down";
        health.sttReason = reason;
        setHealth("whisper", "down", reason);
      } else {
        // ElevenLabs は whisper を起動していない（whisper の死活は unknown のまま）。
        setHealth("stt", "down", reason);
      }
      earsState = "stopped"; // setHealth の broadcast 後も stopped を確定。
      return { ok: false, reason: errMessage(error) };
    }

    earsState = "listening";
    startedAtMs = nowImpl();
    // start 成功 = (whisper ready または ElevenLabs session_started)・ffmpeg spawn 済み
    // （楽観的 up。以後の死は診断で down に落ちる）。
    if (engine === "whisper") {
      health.whisper = "up";
      health.whisperReason = null;
    }
    health.stt = "up";
    health.sttReason = null;
    health.ffmpeg = "up";
    health.ffmpegReason = null;
    broadcastState();
    return { ok: true, ears };
  }

  /**
   * 配信の入口を閉じる（閉じる段・場が正本を手放し耳の束を畳んだあと）。耳の状態を Stopped に戻す。耳が開いていなかったら
   * 状態だけ（旧 stopEars と同じ）。サーバを閉じるとき（shutdown）は放送しない（旧 close() と同じ）。
   * @param {{ hadEars?: boolean; shutdown?: boolean }} [info]
   */
  function closeStreamEntrance(info = {}) {
    earsState = "stopped";
    if (info.shutdown) {
      startedAtMs = null;
      return;
    }
    if (!info.hadEars) return;
    startedAtMs = null;
    health.whisper = "unknown";
    health.whisperReason = null;
    health.ffmpeg = "unknown";
    health.ffmpegReason = null;
    health.stt = "unknown";
    health.sttReason = null;
    broadcastState();
  }

  /** 配信の場が開きかけ・閉じかけ・開いているときの断りの文面。 @param {string} phase */
  function streamBusyMessageFor(phase) {
    return phase === "opening"
      ? "配信を始めている途中（少し待ってからもう一度）"
      : phase === "closing"
        ? "配信を終えている途中（記録中・少し待ってからもう一度）"
        : "配信の途中（配信を終えてから始め直す）";
  }

  /**
   * 配信の体験の口（discord-mode.md §4.3）。場の段は体験をこの口だけで呼ぶ（Discord の口も同じ形・normalizeVenueExperience）。
   * wording / teaching / judgeSet は Domain C の置き場（語の組・①に足す体験の教え・判定の問いの組み立て）。配信は null = 今の
   * 配信の既定（②④・skills/recall.md の配信の語・①に足す教えは無し・今の speak-now の問い）。
   */
  const streamExperience = Object.freeze({
    kind: /** @type {const} */ ("stream"),
    prepareEntrance: prepareStreamEntrance,
    abortEntrance: abortStreamEntrance,
    openEntrance: openStreamEntrance,
    closeEntrance: closeStreamEntrance,
    // 開いたあと（始める 10）: YouTube（Connect 済みなら持ち込む・この起動で入れた URL ならつなぐ。つながらなくても場は開く）。
    // 人間ゲート前の直し: 場を先に open にし、つなぐのは待たない（後ろでつなぐ・reject しない Promise を捨てる）。
    afterOpen: () => {
      void youtubeComments.startForStream();
    },
    // 開いたあとの片付け（閉じる段の最初）: YouTube の器官を畳む。
    foldAfterOpen: () => youtubeComments.fold(),
    busyMessage: streamBusyMessageFor,
    wording: null,
    teaching: null,
    judgeSet: null
  });
  // 外から渡された Discord の体験の口（discordExperience）は、snapshot が読むので先頭の方で作る（Discord モード Domain D）。

  /**
   * 始めるの体験を選ぶ（省けば配信）。
   * @param {unknown} value
   * @returns {{ ok: true; experience: any } | { ok: false; status: number; error: string }}
   */
  function chooseVenueExperience(value) {
    const kind = value === undefined || value === null ? DEFAULT_VENUE_EXPERIENCE : value;
    if (kind === "stream") return { ok: true, experience: streamExperience };
    if (kind === "discord") {
      return discordExperience
        ? { ok: true, experience: discordExperience }
        : { ok: false, status: 503, error: DISCORD_EXPERIENCE_UNAVAILABLE_MESSAGE };
    }
    return { ok: false, status: 400, error: "invalid experience" };
  }

  /** 開いている場の体験の種類（閉じていれば null）。 */
  function venueExperienceKind() {
    return venueExperience ? venueExperience.kind : null;
  }

  /**
   * 開いている場の接続の状態（Discord モード Domain D・snapshot の stream.connection）。配信の場・閉じている間は null。
   * @returns {"joining" | "joined" | "disconnected" | "outside" | null}
   */
  function venueConnectionStatus() {
    if (!venueExperience || typeof venueExperience.connectionStatus !== "function") return null;
    try {
      return venueExperience.connectionStatus();
    } catch {
      return null;
    }
  }

  /**
   * 開いている場の今いる VC の名前（Discord モード Domain I・snapshot の stream.vcName）。配信の場・閉じている間は null。
   * @returns {string | null}
   */
  function venueVoiceChannelName() {
    if (!venueExperience || typeof venueExperience.voiceChannelName !== "function") return null;
    try {
      return venueExperience.voiceChannelName();
    } catch {
      return null;
    }
  }

  /**
   * 開いている Discord の場で、どの VC にもいないか（Discord モード Domain I・§13.3）。VC の外で待っている（"outside"）と、
   * 入る・移るの途中（"joining"・出口がまだ無い）の間は真。接続の状態を持たない口・配信の場・閉じている間は偽。
   */
  function venueOutsideVoice() {
    if (!venueExperience || venueExperience.kind !== "discord") return false;
    const c = venueConnectionStatus();
    return c === "outside" || c === "joining";
  }

  /** Discord の場（開きかけ・開いている・閉じかけ）か。準備の書き換えと一覧の読み込みを断る。 */
  function discordVenueActive() {
    return venueExperience != null && venueExperience.kind === "discord";
  }

  /**
   * 開いている（開きかけ・閉じかけを含む）場の言葉（Discord モード Domain C）。閉じていれば null。wording / teaching が null なら
   * 配信の既定（配信の語・①に足す教えは無し）。cockpit.mjs が②の保存を頼んだ時点・①のセッションを作る時点・会話指示の編集画面で読む。
   * @returns {{ experience: string; wording: any; teaching: string | null } | null}
   */
  function venueContext() {
    if (!venueExperience) return null;
    return Object.freeze({
      experience: venueExperience.kind,
      wording: venueExperience.wording ?? null,
      teaching: venueExperience.teaching ?? null
    });
  }

  /** 開いている場の判定の組（閉じている・配信なら null = 今の配信の問い）。 */
  function venueJudgeSet() {
    return venueExperience && venueExperience.judgeSet ? venueExperience.judgeSet : null;
  }

  /**
   * Discord の場（開きかけ・開いている・閉じかけ）か = 話し始めを speak-now に固定し、自発の発火の予定（沈黙・区切り・合いの手・
   * 呼びかけ）を作らない場か（Discord モード Domain F・discord-mode.md §8・scope §22・§23）。配信の場・閉じている間は false。
   * 名前を呼ばれたかの照合も発火の予定の中にしか無いので、Discord では器が名前で判定を飛ばす道は無い（判定が文脈から見る）。
   */
  function venueFixesSpeakNow() {
    return discordVenueActive();
  }

  /**
   * 今効いている話し始めの方式（Discord モード Domain F）。Discord の場では "speak-now"（ロールの方式 speakStartMode は読まない・
   * 書き換えない）、それ以外はロールの方式のまま。
   * @returns {"classic" | "speak-now"}
   */
  function effectiveSpeakStartMode() {
    return venueFixesSpeakNow() ? "speak-now" : speakStartMode;
  }

  // ── 会話の正本（場のもの・Discord モード Domain A・discord-mode.md §3.1）──────────────────────────
  //
  //  場が開くとき（openStream の 4、入口の前）に場の共通の段が作り、入口には積む口として渡す。購読は場が 1 回だけ張る（耳が
  //  N 本でも N 重にならない）: 追記 → 発火の予定と speak-now（どの話者の行も・従来の耳の onTranscript の前半）、破棄 → 放送。
  //  耳ごとの情報（遅延・audioCtx・文字起こしの方式）は耳ごとの口（makeEarTranscriptMouth）で受ける。
  //  Discord モード Domain B: 手放すのも場の共通の段（閉じる段の「入口を閉じる」の直前・始められなかったとき・サーバを
  //  閉じるとき）。耳を畳むこと（耳が抜けること）では手放さない。配信では閉じる段で耳を畳むのと同じ時なので、正本が読める間は
  //  従来と同じ（閉じた後・記録中は正本が無い）。

  /**
   * 正本を作って購読を張る（前の正本が残っていれば先に手放す）。
   * @returns {ReturnType<typeof createTranscriptBuffer>}
   */
  function openVenueTranscript() {
    releaseVenueTranscript();
    // 咳払いの落としの「判定なし」の警告は場ごとに 1 回（新しい場で数え直す）。
    coughFilterOffWarned = false;
    // 時計は場の時計（窓を切る判定と同じ・本番はどちらも Date.now で、耳が自前で作っていたときと同じ）。
    const buffer = createTranscriptBuffer({ nowImpl });
    venueTranscript = buffer;
    venueTranscriptUnsubs = [
      buffer.onAppend((entry) => {
        // 下の予定や判定がこの行で返事を始める前に、気になった一言へ文字を届ける。
        pipeline?.voiceHeard?.(entry);
        if (isGameScreenEntry(entry)) {
          const { appended, discarded } = buffer.stats();
          broadcast("transcript", { ...toWireEntry(entry), appended, discarded });
          return;
        }
        // Discord モード Domain J（§13.5）: 出来事の行は判定にも発火の予定にも回さない（判定のきっかけにしない・発火の流れは
        // 変えない）。チャッピーは次の発火の会話の窓で出来事を見る。
        if (isEventEntry(entry)) return;
        // S6 自発発火: 転写を発火スケジューラへ回す（you = 呼びかけ照合 + 活動 / soul = 不応期リセット /
        // viewer = handleTranscript 内で no-op ★二重発火の断ち）。scheduler は soul 発話を不応期の基点に使うため
        // you / soul 両方を要る。viewer は scheduler 内で無視される。
        visualThinking?.transcript(entry);
        longTermVenue?.thinking()?.transcript(entry);
        if (fireScheduler) fireScheduler.handleTranscript(entry);
        // speak-now: you の転写 1 件ごとに判定（soul/viewer は部品内で無視・モード外/OFF/KILL も部品内で無視）。
        if (speakNow) speakNow.handleTranscript(entry);
      }),
      // 破棄の購読（正本の破棄を footer の diagnostic 材料に）。
      // 咳払いの落とし（段階 2・cough-filter-stage2-plan.md §2 の 5）: reason "cough" のときだけ、耳が積むはずだった文字（text）と
      // Speech の確率（speech）を足す（画面の札のホバーの材料）。文字と確率が出るのはこの放送だけ（診断・警告・ログ・ファイルには
      // 出さない）。誰の咳か（名前・id・耳の key）は載せない。blank の形は今のまま（文字を載せない）。
      buffer.onDiscard((info) => {
        const stats = buffer.stats();
        broadcast("discard", {
          startMs: info.startMs,
          endMs: info.endMs,
          reason: info.reason,
          appended: stats.appended,
          discarded: stats.discarded,
          ...(info.reason === "cough" ? { text: info.text, speech: /** @type {any} */ (info).speech } : {})
        });
      })
    ];
    syncDirectAudio();
    return buffer;
  }

  /** 正本を手放す（購読を外す・冪等）。写しが要るなら先に取っておく（closeStream の 1）。 */
  function releaseVenueTranscript() {
    for (const unsub of venueTranscriptUnsubs) {
      try {
        unsub();
      } catch {
        // best-effort
      }
    }
    venueTranscriptUnsubs = [];
    venueTranscript = null;
    longTermVenue?.sync();
    syncDirectAudio();
  }

  // ── 場の共通の段: 目・耳の束・入口を閉じる（Discord モード Domain B）────────────────────────────

  /**
   * 目を起こす（始める 7・旧名 onEarsStarted と新しい名 onEyesStart・待たない・投げても場は止めない）。Discord モード Domain G:
   * 体験の口が「目を起こさない」と言えば（Discord の場で見る窓を選んでいない・設計 §4.3 の 7）起こさない。配信の口は言わない
   * （今まで通り起こす）。止める口は冪等なので、閉じる段では今まで通り呼ぶ。
   */
  function startVenueEyes() {
    if (!venueEyesWanted()) return;
    callEarsHook(onEarsStarted);
    callEarsHook(onEyesStart);
  }

  /** 目を止める（閉じる段・close()・冪等な口を渡す前提）。 */
  function stopVenueEyes() {
    callEarsHook(onEarsStopped);
    callEarsHook(onEyesStop);
  }

  /**
   * 耳の束を畳む（冪等）。畳んだら true（耳が開いていなかったら false）。
   * @returns {Promise<boolean>}
   */
  async function foldVenueEars() {
    if (!pipeline) return false;
    const ears = pipeline;
    pipeline = null;
    voiceVenue?.close();
    streamDirectAudio = null;
    syncDirectAudio();
    try {
      await ears.dispose();
    } catch {
      // best-effort
    }
    return true;
  }

  /**
   * 入口を閉じる（閉じる段・旧 stopEars のうち目を除いた所）: 正本を手放す（場）→ 耳の束を畳む（場）→ 入口を閉じる（体験）。
   * 転写の写しは closeStream が先に取る（ここでは記録しない）。
   * @param {any} experience
   */
  async function closeVenueEntrance(experience) {
    // 正本は場のもの。配信では耳を畳むのと同じ時に手放す（畳んだ後は正本が読めない＝従来どおり）。
    releaseVenueTranscript();
    const hadEars = await foldVenueEars();
    await experience.closeEntrance({
      hadEars, shutdown: false,
      ...(remoteVenue && venueLifecycle.phase === "closing" ? { retainGuildLease: true } : {})
    }, venueControlContext());
  }

  // ── 場（配信を始める / 終える・配信の組み直し Domain D・stream-restructure.md §3）──────────────
  //
  //  「配信を始める」「配信を終える」をそれぞれ 1 本の関数にまとめる（openStream / closeStream）。API（POST
  //  /api/stream/start・/api/stream/stop と、後方互換の /api/ears/start・/api/ears/stop）と、Ctrl+C（cockpit.mjs の
  //  shutdown が endStream を呼ぶ）はどれもここを通る（別の道を残さない）。
  //  始める: ロールを固める → 場の記録を作り直す → KILL を OFF → 判定・発火の予定・コメント反応・思い出しの係の積み残しを
  //  捨てる → 耳・目・声 → 頭のセッション → 体があれば器（つながらなければ場は開かない）→ YouTube（Connect 済みなら持ち込み、
  //  この起動で入れた URL ならつなぐ・前回の起動から欄に残っているだけの URL はつながない・つながらなくても開く）。
  //  終える: 写し → 畳む → 記憶の最後の保存を待つ（closing の間 = 「記録中」）→ 閉じる。
  //
  //  Discord モード Domain B（discord-mode.md §4.2 案 A・§4.3）: 1 本のまま「場の共通の段」と「体験の口」に分けた。
  //  始める: 1 ロールの一覧を固める → 2 場の記録（ロールごと）→ 3 KILL を OFF・判定・予定・思い出しの係 → 4 会話の正本 →
  //  5 **入口を開く**（下見 → 6 の声の engine の用意（ロールごと）→ 開く）→ 6 再生器（ロールごと）→ 7 目 → 8 頭のセッション
  //  （ロールごと）→ 9 器（ロールごと）→ 10 **開いたあと**（配信は YouTube）。太字が体験の口。
  //  配信の今の順（耳の下見 → 声の engine → 耳 → 再生器・目）と失敗のふるまいはそのまま（声の engine の用意は今も耳を
  //  起こす前・文字起こしのキー切れの後）。
  //  終える: 写し → **開いたあとの片付け**（YouTube）→ 判定・予定・思い出しの係 → 声を止める → 目 → 正本を手放す → 耳の束 →
  //  **入口を閉じる** → 頭のセッション → 器 → 記憶の最後の保存 → 閉じる。目は入口より先（配信の今の順のまま）。Ctrl+C も同じ道。

  /**
   * 判定の積み残しを捨てる（speak-now・コメント反応の忙しい間の積み残し・弾く判定の待ち行列・相槌の印・文字起こしの
   * 遅延の控え）。
   */
  function discardJudgments() {
    if (speakNow) speakNow.reset();
    if (commentReact) commentReact.reset();
    youtubeComments.clearPending();
    backchannelFirePending = false;
    sttLatencyBySeq.clear();
  }

  /**
   * 判定部品を畳む（積み残しを捨てた上で dispose・走っている判定の結果が後から返っても無視する）。畳んだ部品は場が閉じて
   * いる間の置き場として残す（話し始めの方式の切り替えの reset などは何もしない）。
   */
  function parkJudges() {
    discardJudgments();
    for (const judge of [speakNow, commentReact]) {
      if (!judge) continue;
      try {
        judge.dispose();
      } catch {
        // best-effort
      }
    }
  }

  /** 判定部品を作り直す（配信を始める の 3・前の場の走っている判定の結果を新しい場に混ぜない）。 */
  function renewJudges() {
    parkJudges();
    if (makeSpeakNow) speakNow = makeSpeakNow();
    if (makeCommentReact) commentReact = makeCommentReact();
  }

  /**
   * 発火の予定を畳む（タイマを解除する）。畳んだ実体は場が閉じている間の値の置き場として残す（自発の ON/OFF・口数は
   * 読み書きできるが、タイマはもう張らない・fire-scheduler の dispose の契約）。次の「配信を始める」で作り直す。
   */
  function parkFireScheduler() {
    if (!fireScheduler) return;
    try {
      fireScheduler.dispose();
    } catch {
      // best-effort
    }
  }

  /** 発火の予定を作り直す（積み残しを捨てる・reset が無いので作り直す）。自発の ON/OFF・口数は前の値を引き継ぐ。 */
  function renewFireScheduler() {
    if (!makeFireScheduler) return;
    const enabled = fireScheduler ? fireScheduler.isEnabled() : selfFireInitialEnabled;
    const verbosity = fireScheduler ? fireScheduler.getVerbosity() : verbosityInitialMode;
    parkFireScheduler();
    fireScheduler = makeFireScheduler({ enabled, verbosity });
  }

  /** 思い出しの係を畳む（走っている④の結果が後から返っても無視する・届ける列も捨てる）。 */
  function parkRecallDesk(drainAccepted = false) {
    if (!recallDesk) return;
    try {
      if (drainAccepted) recallDesk.stopAccepting();
      else recallDesk.dispose();
      fireOrchestrator?.discardDeferredInstructions?.("recall");
    } catch {
      // best-effort
    }
    recallDesk = null;
  }

  /** 受付済みの仕事だけを待つ。会話への配送は parkRecallDesk で止めてある。 */
  async function drainVenueTasks(desk = recallDesk) {
    await Promise.all([desk?.waitForIdle(), venueTaskResources?.waitForIdle()]);
    if (desk?.getCleanupFailures().length) venueTaskResources?.retainOnUnconfirmedExit();
  }

  async function releaseVenueTasks() {
    const resources = venueTaskResources;
    venueTaskResources = null;
    try {
      const result = await resources?.release();
      if (result?.retained) throw new Error(`場の作業領域を保持しました（プロセスの終了を確認できません）: ${result.retained}`);
    } finally {
      await releaseReflectionWorkspace();
    }
  }

  async function releaseReflectionWorkspace() {
    const room = reflectionWorkspace;
    reflectionWorkspace = null;
    completedReflection = undefined;
    try {
      await room?.dispose();
    } catch {
      throw new Error("振り返り用の一時ファイルを削除できませんでした");
    }
  }

  /** 思い出しの係を作り直す（積み残しを捨てる・reset が無いので作り直す）。 */
  function renewRecallDesk() {
    parkRecallDesk();
    if (makeRecallDesk) recallDesk = makeRecallDesk();
  }

  /**
   * 場の器官を畳む（配信を終える の 2・始めるの途中の失敗の巻き戻し）。順は設計 §3 のとおり YouTube → 判定・
   * 発火の予定 → （鳴っている声を止める）→ 目・耳 → 頭のセッション → 器。器は体の有無に関わらず畳む（体ありの Fire の
   * あと体なしへ替えたときの開きっぱなしを防ぐ）。
   * 1 つの段が想定外に投げても残りの段は畳む（耳・頭のセッション・器を畳み残さない）。投げた段があれば、全部を畳んだ
   * あとで最初の例外を投げ直す（呼び出し側の catch が「想定外のエラー」として扱う・配信の組み直し 仕上げ）。
   * Discord モード Domain B: chat = 体験の「開いたあとの片付け」（配信は YouTube）、ears = 目と入口（場の正本を手放し・耳の束を
   * 畳み・体験の入口を閉じる）。頭のセッションと器はロールごとの束の口。
   * @param {{ chat: boolean; ears: boolean; session: boolean; closeSession?: (hook: Function, role: any) => any }} what
   */
  async function foldStream(what) {
    const experience = venueExperience ?? streamExperience;
    /** @type {{ error: unknown } | null} */
    let failure = null;
    /** @param {() => unknown} fn */
    const step = async (fn) => {
      try {
        await fn();
      } catch (error) {
        if (!failure) failure = { error };
      }
    };
    if (what.chat) await step(() => experience.foldAfterOpen());
    await step(() => parkJudges());
    await step(() => parkFireScheduler());
    // 鳴っている・考えている返事を止める（キルと同じ切り方）。KILL の表示（killed）は替えない＝次の始めるで revive する。
    await step(async () => {
      if (fireOrchestrator && typeof (/** @type {any} */ (fireOrchestrator).kill) === "function" && fireOrchestrator.getState() !== "idle") {
        try {
          await /** @type {any} */ (fireOrchestrator).kill();
        } catch {
          // best-effort
        }
      }
    });
    if (what.ears) {
      // 目（場の共通の段）→ 正本・耳の束（場）→ 入口（体験）。目が入口より先なのは配信の今の順のまま。
      await step(() => stopVenueEyes());
      await step(() => closeVenueEntrance(experience));
    }
    if (what.session) await step(() => runRoleHooksAll("closeSession", what.closeSession));
    await step(() => runRoleHooksAll("closeBody"));
    if (failure) throw failure.error;
  }

  /**
   * ロールを選んだ・直した結果の口数・話し始め・声の方式を、サーバの現況（scheduler・話し始め・Start の既定）に入れる
   * （値の出どころはロール・設計 §5・POST /api/role・/api/role/edit・/api/role/new の共通）。
   * @param {{ verbosity?: unknown; speakStartMode?: unknown; ttsEngine?: unknown }} result
   */
  function applyRoleResult(result) {
    if (fireScheduler && (result.verbosity === "quiet" || result.verbosity === "normal" || result.verbosity === "chatty")) {
      fireScheduler.setVerbosity(result.verbosity);
    }
    if (result.speakStartMode === "classic" || result.speakStartMode === "speak-now") {
      applySpeakStartMode(result.speakStartMode);
    }
    if (TTS_ENGINES.includes(/** @type {any} */ (result.ttsEngine))) ttsEngine = /** @type {any} */ (result.ttsEngine);
  }

  /**
   * 場が開いていない間（閉じている・開きかけ・閉じかけ）の手動の発火（POST /api/fire・/api/vision-fire・AHK のホットキー）を
   * 409 で断る（配信の組み直し Domain E・Undine の追認: 頭のセッションは場の始まりで作るので、場の外で立てない）。
   * Discord モード Domain H: 断ったことを onFireRefused にも渡す（session-usage の fire-refused の行）。
   * @param {import("node:http").ServerResponse} res
   * @param {{ vision: boolean }} [fire]  どちらの手動の Fire か（記録用）。
   * @returns {boolean}  断ったら true。
   */
  function refuseManualFireOutsideStream(res, fire = { vision: false }) {
    if (venueLifecycle.phase === "open") {
      // Discord モード Domain I（§13.3）: Discord の場で、どの VC にもいない間の手動の発火も断る（出口が無いと声が手元の
      // スピーカーに戻るため）。記録は 1 回だけ（orchestrator へは届けない）。応答は場の外の断りと同じ形。
      if (!venueOutsideVoice()) return false;
      reportFireRefused({ cause: "manual", reason: "not-in-vc", vision: fire.vision === true });
      sendJson(res, 409, {
        fired: false,
        reason: "not-in-vc",
        error: NOT_IN_VC_FIRE_MESSAGE,
        state: fireOrchestrator ? fireOrchestrator.getState() : "idle"
      });
      return true;
    }
    reportFireRefused({ cause: "manual", reason: "stream-not-open", vision: fire.vision === true });
    sendJson(res, 409, {
      fired: false,
      reason: "stream-not-open",
      error: "配信を始めてから押す（配信の外では発火しない）",
      state: fireOrchestrator ? fireOrchestrator.getState() : "idle"
    });
    return true;
  }

  /** 場が開きかけ・閉じかけ・開いているときの断りの文面（開いている場の体験の口の文面・閉じていれば配信の文面）。 */
  function streamBusyMessage() {
    return (venueExperience ?? streamExperience).busyMessage(venueLifecycle.phase);
  }

  /** 場を閉じた状態に戻す（体験とロールの一覧も手放す）。 */
  function clearVenue() {
    neutral?.close();
    youtubeComments.clearReceived();
    localTaskResults.length = 0;
    memoryOrganising = false;
    venueExperience = null;
    venueRoles = null;
    if (discordVenueOptions?.voicePrepared) {
      try {
        options.releaseDiscordVenueVoice?.();
      } catch {
        // best-effort
      }
      voice.engine = null;
      voice.status = "unknown";
      voice.reason = null;
    }
    discordVenueOptions = null;
    // Discord モード Domain D: 場の間だけの文字起こしの方式も手放す（配信の選択に戻る）。
    venueSttEngine = null;
    venueEarsPaused = false;
  }

  /**
   * 場を開く・閉じる途中の想定外の例外の文面（Discord モード Domain D）。配信は今の文面のまま。外から渡された体験は口の文面
   * （normalizeVenueExperience。Discord は生のエラー文を入れない）。
   * @param {any} experience @param {"opening" | "closing"} phase @param {unknown} error
   */
  function unexpectedVenueErrorMessage(experience, phase, error) {
    if (experience && experience !== streamExperience && typeof experience.unexpectedErrorMessage === "function") {
      return experience.unexpectedErrorMessage(phase, errMessage(error));
    }
    return phase === "closing"
      ? `配信を終える途中で想定外のエラー（${errMessage(error)}）`
      : `配信を始められない（想定外のエラー: ${errMessage(error)}）`;
  }

  function checkOpening(request) {
    const chosen = chooseVenueExperience(request.experience);
    if (!chosen.ok) return { ok: false, status: chosen.status, error: chosen.error, state: snapshot() };
    const experience = chosen.experience;
    if (request.discordVenue !== undefined) {
      const invalid = (/** @type {string} */ error) => ({ ok: /** @type {const} */ (false), status: 400, error, state: snapshot() });
      const input = request.discordVenue;
      if (experience !== discordExperience || !input || typeof input !== "object" || Array.isArray(input)) {
        return invalid("invalid Discord venue options");
      }
      const target = normalizeDiscordPrep(input);
      if (!target.guildId || !target.channelId) return invalid("指定のサーバーと VC が必要です");
      const chatChannelId = input.chatChannelId === undefined ? target.channelId : input.chatChannelId;
      if (chatChannelId !== null && !normalizeDiscordPrep({ channelId: chatChannelId }).channelId) {
        return invalid("読むチャットの指定が正しくない");
      }
      const vision = checkDiscordVisionTarget(input.visionTarget);
      if (!vision.ok) return invalid(vision.reason);
      if (input.selfFire !== undefined && typeof input.selfFire !== "boolean") return invalid("invalid self-fire setting");
      if (input.noBody !== undefined && typeof input.noBody !== "boolean") return invalid("invalid body setting");
      if (input.roleId !== undefined && !isRoleId(input.roleId)) return invalid("invalid role id");
      if (input.model !== undefined && !BRAIN_IDS.includes(input.model)) return invalid("invalid model");
      const role = options.resolveDiscordVenueRole?.(input.roleId, input.model) ?? null;
      if (!role && (options.resolveDiscordVenueRole || input.roleId !== undefined || input.model !== undefined)) {
        return invalid("指定のロールを読めません");
      }
      if (remoteVenue && (!role || role.id !== input.expectedRole?.id || role.brain !== input.expectedRole?.model ||
          typeof input.expectedBotId !== "string" || !input.expectedBotId)) {
        return invalid("候補照合からロールやモデルが変わりました。開場前にもう一度照合してください");
      }
      request = { ...request, discordVenue: {
        guildId: target.guildId, channelId: target.channelId, chatChannelId,
        ...(remoteVenue ? { expectedBotId: input.expectedBotId } : {})
      } };
      const venueRole = role && input.noBody ? Object.freeze({ ...role, body: false }) : role;
      discordVenueOptions = { selfFire: input.selfFire ?? true, visionTarget: vision.title, voicePrepared: false, role: venueRole };
    }
    return { ok: true, experience, request };
  }

  // Only the lead conversation has a room. Device retries must never start a second reflection.
  /** @param {Function} hook @param {any} role @param {() => ReadonlyArray<any>} readTranscript */
  async function closeConversation(hook, role, readTranscript) {
    const workspace = reflectionWorkspace;
    if (!workspace || role !== leadRole()) return hook();
    if (reflectionAttempted) return;
    reflectionAttempted = true;
    /** @type {import("../mind/codex-reflection.mjs").ReflectionRoom | undefined} */
    let room;
    const prepareRoom = async () => room ??= await workspace.prepare(readTranscript());
    try {
      const result = await hook({ prepareRoom, onStage: venueLifecycle.setCloseStage });
      if (result?.status === "completed" && room) {
        completedReflection = {
          room,
          onWarning: () => venueLifecycle.warnOnClose("selection")
        };
      } else if (result?.status === "failed" || result?.status === "completed") {
        venueLifecycle.warnOnClose("reflection");
      } else if (!result && !room) {
        // Older hooks only close the session. Drain late screen receipts without accepting any output.
        await prepareRoom();
      }
    } catch {
      venueLifecycle.warnOnClose("reflection");
    }
  }

  /** @param {any} role @param {Function} hook @param {ReadonlyArray<any>} transcript
   * @param {{recording?: string|null; organising?: string|null}} [previous] */
  function saveRoleRecording(role, hook, transcript, previous) {
    const resources = venueTaskResources;
    return hook(transcript, resources?.writerMaterials(), resources?.retainOnUnconfirmedExit,
      Boolean(remoteVenue), previous, role === leadRole() ? completedReflection : undefined);
  }

  // Both closing workflows use the same device, task and transcript operations.
  const venueClosingOperations = {
    copyTranscript: () => venueTranscript?.all() ?? [],
    currentRecallDesk: () => recallDesk,
    drainVenueTasks,
    /** @param {ReadonlyArray<any>} transcript */
    async foldVenue(transcript) {
      // Stopping speech can append its audible prefix before the venue releases this buffer.
      const closingBuffer = venueTranscript;
      await foldStream({
        chat: true, ears: true, session: true,
        closeSession: (hook, role) => closeConversation(hook, role, () => closingBuffer?.all() ?? transcript)
      });
    },
    parkRecallDesk,
    releaseVenueTasks,
    stopAcceptingTasks: () => venueTaskResources?.stopAccepting()
  };

  const neutral = options.neutral && createNeutralVenue(options.neutral, {
    now: nowImpl,
    getParticipation: () => fireOrchestrator?.getState() === "speaking" ? "speaking"
      : pipeline?.userSpeaking?.() ? "listening" : "neither",
    onChange: broadcastState,
    broadcastDiagnostic: (event) => broadcast("diagnostic", event)
  });
  function openNeutral(resume = false) {
    if (!closed && !killed && venueLifecycle.phase === "open" && venueTranscript) {
      neutral?.open(venueTranscript, resume);
    }
  }

  const venueLifecycle = createVenueLifecycle({
    ...venueClosingOperations,
    broadcastState,
    checkOpening,
    clearVenue,
    createTaskResources: () => { venueTaskResources = createVenueTaskResources(); },
    currentExperience: () => venueExperience ?? streamExperience,
    errMessage,
    foldStream,
    freezeVenue(experience) {
      venueExperience = experience;
      venueRoles = Object.freeze(configuredRoles());
    },
    hasTranscript: () => venueTranscript !== null,
    installEars(ears) {
      if (ears && pipeline !== ears) pipeline = ears;
    },
    normalizeEntranceResult,
    nowImpl,
    onOpened() {
      reflectionAttempted = false;
      // One conversation session belongs to the lead role, including a Discord venue override.
      try {
        const roleId = currentRoleIdentity()?.id;
        if (isRoleId(roleId) && brainStatusImpl?.()?.brain === "codex-63-astra") {
          reflectionWorkspace = (options.reflectionWorkspaceFactory ?? createReflectionWorkspace)({
            roleId, nowImpl, onPhotoFailure() {
              venueLifecycle.warnOnClose("photo");
              broadcast("diagnostic", { type: "reflectionPhotoFailed" });
            }
          });
        }
      } catch {
        venueLifecycle.warnOnClose("workspace");
        broadcast("diagnostic", { type: "reflectionWorkspaceFailed" });
      }
      longTermVenue?.sync();
      longTermControl.syncKilledVenue(killed ? venueExperience?.kind : null);
      syncVisualSources();
      openNeutral();
    },
    onClosing() {
      longTermVenue?.sync();
      longTermControl.syncKilledVenue(null);
      visualThinking?.cancel();
      neutral?.close();
      syncDirectAudio();
      syncVisualSources();
    },
    openVenueTranscript,
    resolveVoiceKind(prepared) {
      if (prepared.voiceKind === "aivis" || prepared.voiceKind === "elevenlabs") return prepared.voiceKind;
      return discordVenueOptions?.role?.voice.engine ?? ttsEngine;
    },
    prepareVoices(kind) {
      if (discordVenueOptions) discordVenueOptions.voicePrepared = true;
      return prepareVenueVoices(kind);
    },
    reportVoiceFailure(kind, reason) {
      voice.engine = kind;
      voice.status = "down";
      voice.reason = clipVoiceReason(reason);
      broadcastState();
    },
    releaseVenueTranscript,
    resetConversation() {
      // 3. KILL を OFF に戻す。判定・発火の予定・コメント反応・思い出しの係の積み残しを捨てる。
      killed = false;
      try {
        /** @type {any} */ (fireOrchestrator)?.revive?.();
      } catch {
        // best-effort
      }
      renewJudges();
      // Discord モード Domain F: Discord の場では発火の予定を作らない（畳んだまま = 場が閉じている間と同じ。自発の ON/OFF と口数の
      // 置き場としてだけ使い、タイマは張らない・届く VAD・転写・コメントは畳んだ予定が無視する）。自発の ON/OFF は「判定で話し始める
      // かどうか」のつまみとして speak-now の isActive が読む。配信は今まで通り作り直す。
      if (venueFixesSpeakNow()) parkFireScheduler();
      else renewFireScheduler();
      renewRecallDesk();
    },
    runRoleHooks,
    saveRecording(transcript) {
      return runRoleHooksAll("saveFinal", async (hook, role) => {
        try {
          const result = await saveRoleRecording(role, hook, transcript);
          if (result?.recording && !["saved", "not-needed"].includes(result.recording)) {
            venueLifecycle.warnOnClose("recording");
          }
          if (result?.organising && !["organised", "not-due"].includes(result.organising)) {
            venueLifecycle.warnOnClose("organising");
          }
        } catch {
          venueLifecycle.warnOnClose("memory");
        }
      });
    },
    serverClosed: () => closed,
    snapshot,
    startVenueEyes,
    startVenueVoiceResources,
    streamBusyMessage,
    unexpectedVenueErrorMessage,
    venueControlContext,
    venueEntranceContext
  });
  const { closeStream, endStreamForShutdown, openStream } = venueLifecycle;

  /**
   * POST の始めるの body を確かめて openStream に渡す（/api/stream/start と /api/ears/start の共通）。
   * @param {import("node:http").IncomingMessage} req
   * @param {import("node:http").ServerResponse} res
   * @param {URL} url
   */
  async function handleStreamStart(req, res, url, remote = false) {
    if (venueLifecycle.phase !== "closed") {
      // 場が開いている間はマイク・文字起こしを替えない（始め直すには終えてから）。
      sendJson(res, 409, { error: streamBusyMessage(), state: snapshot() });
      return;
    }
    const body = await readJsonBody(req);
    if (remote && (body.experience !== "discord" || body.discordVenue === undefined || body.sttEngine !== undefined || body.ttsEngine !== undefined)) {
      sendJson(res, 400, { error: "Discord の場に必要な指定がありません" });
      return;
    }
    // 文字起こしの方式（任意・省略時は現在の選択）。未知値は 400（誤 POST を早期に弾く）。
    if (body.sttEngine !== undefined && body.sttEngine !== null && !STT_ENGINES.includes(body.sttEngine)) {
      sendJson(res, 400, { error: "invalid stt engine", state: snapshot() });
      return;
    }
    // 声の方式（任意・省略時は現在の選択）。未知値は 400（sttEngine と同じ）。
    if (body.ttsEngine !== undefined && body.ttsEngine !== null && !TTS_ENGINES.includes(body.ttsEngine)) {
      sendJson(res, 400, { error: "invalid tts engine", state: snapshot() });
      return;
    }
    // 体験の種類（Discord モード Domain B・任意・省略時は "stream"）。未知値は 400（sttEngine と同じ）。Discord の口が無ければ
    // openStream が 503 で断る（場は開かない）。
    if (body.experience !== undefined && body.experience !== null && !VENUE_EXPERIENCES.includes(body.experience)) {
      sendJson(res, 400, { error: "invalid experience", state: snapshot() });
      return;
    }
    // body を読む間に別の始めるが割り込んでいたら断る。
    if (venueLifecycle.phase !== "closed") {
      sendJson(res, 409, { error: streamBusyMessage(), state: snapshot() });
      return;
    }
    const deviceRaw = body.device ?? url.searchParams.get("device") ?? (await resolveLastDevice());
    const result = await openStream({
      device: deviceRaw ?? null,
      sttEngine: body.sttEngine ?? undefined,
      ttsEngine: body.ttsEngine ?? undefined,
      experience: body.experience ?? undefined,
      discordVenue: body.discordVenue
    });
    sendJson(res, result.ok ? 200 : result.status, result.ok ? result.state : { error: result.error, state: result.state });
  }

  async function handleStreamSttEngine(req, res) {
    const { sttEngine: engine } = await readJsonBody(req);
    if (!STT_ENGINES.includes(engine)) {
      sendJson(res, 400, { error: "invalid stt engine" });
      return;
    }
    if (venueLifecycle.phase !== "closed" || sttPreferenceSave) {
      sendJson(res, 409, { error: "文字起こしの方式を変更できない" });
      return;
    }
    sttPreferenceSave = Promise.resolve().then(async () => {
      await onSetSttEngine?.(engine, { strict: true });
      sttEngine = engine;
      streamPrepRevision++;
    });
    try {
      await sttPreferenceSave;
    } catch {
      sendJson(res, 500, { error: "文字起こしの方式を保存できない" });
      return;
    } finally {
      sttPreferenceSave = null;
    }
    broadcastState();
    sendJson(res, 200, snapshot());
  }

  async function handleStreamOcrEnabled(req, res) {
    const { enabled } = await readJsonBody(req);
    if (typeof enabled !== "boolean") {
      sendJson(res, 400, { error: "invalid screen OCR setting" });
      return;
    }
    try {
      settings.setStreamOcrEnabled?.(enabled);
    } catch {
      sendJson(res, 500, { error: "画面の文字起こしの設定を保存できない" });
      return;
    }
    ocrEnabled = enabled;
    streamPrepRevision++;
    syncGameDialogueOcr();
    broadcastState();
    sendJson(res, 200, snapshot());
  }

  async function handleDirectAudio(req, res) {
    const parsed = await readJsonBodyStrict(req);
    if (!parsed.ok) {
      sendJson(res, 400, { error: "malformed JSON body" });
      return;
    }
    const { experience, enabled } = parsed.value;
    if ((experience !== "stream" && experience !== "discord") || typeof enabled !== "boolean") {
      sendJson(res, 400, { error: "invalid direct audio setting" });
      return;
    }
    try {
      if (settings.setDirectAudioEnabled?.(experience, enabled) !== true) throw new Error("direct audio persistence failed");
    } catch {
      sendJson(res, 500, { error: "音声の直接入力の設定を保存できない" });
      return;
    }
    directAudio.setPreference(experience, enabled);
    streamPrepRevision++;
    broadcastState();
    sendJson(res, 200, snapshot());
  }

  async function handleWindowAudio(req, res) {
    const parsed = await readJsonBodyStrict(req);
    if (!parsed.ok) return sendJson(res, 400, { error: "malformed JSON body" });
    const { experience, enabled } = parsed.value;
    if ((experience !== "stream" && experience !== "discord") || typeof enabled !== "boolean") {
      return sendJson(res, 400, { error: "invalid window audio setting" });
    }
    try {
      if (settings.setWindowAudioEnabled?.(experience, enabled) !== true) throw new Error("window audio persistence failed");
    } catch {
      return sendJson(res, 500, { error: "見ている窓の音の設定を保存できない" });
    }
    if (windowAudioPreferences[experience] !== enabled) streamPrepRevision++;
    windowAudioPreferences[experience] = enabled;
    syncVisualSources();
    broadcastState();
    sendJson(res, 200, snapshot());
  }

  /**
   * Discord の準備の読み書き（Discord モード Domain D）。GET → 200 `{ prep }`。POST（body `{ guildId?, channelId?, sttEngine? }`・
   * null / "" で消す）→ 200 `{ prep }`・形が違えば 400 `{ error }`・Discord の場の間は 409 `{ error }`（場が閉じている間に選ぶ）。
   * prep = `{ guildId, channelId, sttEngine }`（どれも string | null）。Discord の入口が無ければ 503。
   * @param {import("node:http").IncomingMessage} req @param {import("node:http").ServerResponse} res @param {string} method
   */
  async function handleDiscordPrep(req, res, method) {
    const store = discordExperience ? discordExperience.prep : null;
    if (!store) {
      sendJson(res, 503, { error: DISCORD_EXPERIENCE_UNAVAILABLE_MESSAGE });
      return;
    }
    if (method === "GET") {
      sendJson(res, 200, { prep: store.get() });
      return;
    }
    const body = await readJsonBody(req);
    if (discordVenueActive()) {
      sendJson(res, 409, { error: streamBusyMessage() });
      return;
    }
    /** @type {any} */
    let result;
    try {
      result = store.set(body);
    } catch {
      result = { ok: false, reason: "Discord の準備を保存できない" };
    }
    if (!result || result.ok !== true) {
      sendJson(res, 400, { error: (result && typeof result.reason === "string" && result.reason) || "Discord の準備の形が違う" });
      return;
    }
    sendJson(res, 200, { prep: result.prep });
  }

  /**
   * Discord の場の見る窓（目）の読み書き（Discord モード Domain G・設計 §9「Discord の準備: 見る窓（目）」・§4.3 の 7）。
   * GET → 200 `{ visionTarget: { title } }`。POST（body `{ title }`・null / "" で消す = Discord の場で目を起こさない）→ 200
   * `{ visionTarget: { title } }`・形が違えば 400 `{ error }`。
   * 配信の見る窓（POST /api/vision-target・snapshot の visionTarget）とは別に持つ。Discord の入口が無ければ 503。
   * Discord モード Domain K（設計 §13.4 の 3）: Discord の場の間も選び直せる（G の 409 を外した）。発火が撮る窓は発火のたびに
   * 読む（cockpit.mjs の createVenueVisionTarget）ので、選び直したら次の発火から新しい窓を撮る。窓の変更時に前の取得セッションと履歴を破棄する。
   * 開いている Discord の場で窓を選んだら目を起こし（syncDiscordVenueEyes）、「使わない」にしたら止める。
   * @param {import("node:http").IncomingMessage} req @param {import("node:http").ServerResponse} res @param {string} method
   */
  async function handleDiscordVisionTarget(req, res, method) {
    const store = discordExperience ? discordExperience.visionTarget : null;
    if (!store) {
      sendJson(res, 503, { error: DISCORD_EXPERIENCE_UNAVAILABLE_MESSAGE });
      return;
    }
    if (method === "GET") {
      /** @type {unknown} */
      let title = null;
      try {
        title = discordVisionTitle();
      } catch {
        title = null;
      }
      sendJson(res, 200, { visionTarget: { title: typeof title === "string" ? title : null, selection: currentDiscordSelection() ?? undefined } });
      return;
    }
    const scope = discordVenueOptions;
    const body = await readJsonBody(req);
    if (scope !== discordVenueOptions) {
      sendJson(res, 409, { error: "操作中に場が切り替わりました" });
      return;
    }
    const selection = readSelection(body);
    if (selection === false) return sendJson(res, 400, { error: "窓の識別情報が不正です" });
    /** @type {any} */
    let result;
    try {
      if (discordVenueOptions) {
        result = checkDiscordVisionTarget(body.title);
        if (result.ok) discordVenueOptions.visionTarget = result.title;
      } else {
        result = store.set(body.title, selection?.processName);
      }
    } catch {
      result = { ok: false, reason: "見る窓を保存できない" };
    }
    if (!result || result.ok !== true) {
      sendJson(res, 400, { error: (result && typeof result.reason === "string" && result.reason) || "見る窓の形が違う" });
      return;
    }
    if (scope) scope.selection = selection;
    else discordSelection = selection;
    syncDiscordVenueEyes();
    syncVisualSources();
    broadcastCaptureChange();
    sendJson(res, 200, { visionTarget: { title: result.title ?? null, selection: selection ?? undefined } });
  }

  /**
   * 開いている Discord の場の目を、見る窓の選び直しに合わせる（Discord モード Domain K・§13.4 の 3）。窓を選んでいれば起こす
   * （startVenueEyes が体験の口の eyesWanted を見る・起こす口は冪等 = もう起きていれば何もしない）、「使わない」なら止める。
   * 開いている途中・閉じる途中・配信の場・閉じている間は触らない（開く段の 7 は保存した窓を読む・閉じる段は目を止める）。
   */
  function syncDiscordVenueEyes() {
    if (!discordVenueActive() || venueLifecycle.phase !== "open") return;
    try {
      if (venueEyesWanted()) startVenueEyes();
      else stopVenueEyes();
    } catch {
      // best-effort（目の失敗で見る窓の保存を止めない）。
    }
  }

  /**
   * サーバーとボイスチャンネルの一覧を読み込む（Discord モード Domain D・設計 §9「読み込む」）。今のロールの鍵でログインし、取って
   * ログアウトする。200 `{ guilds: [{ id, name, channels: [{ id, name }] }] }`・読めなければ 502 `{ error }`（決まった文面）・
   * Discord の場の間は 409。Discord の入口が無ければ 503。
   * @param {import("node:http").ServerResponse} res
   */
  async function handleDiscordCatalog(res) {
    const load = discordExperience ? discordExperience.catalog : null;
    if (!load) {
      sendJson(res, 503, { error: DISCORD_EXPERIENCE_UNAVAILABLE_MESSAGE });
      return;
    }
    if (discordVenueActive()) {
      sendJson(res, 409, { error: streamBusyMessage() });
      return;
    }
    /** @type {any} */
    let result;
    try {
      result = await load();
    } catch {
      result = null;
    }
    if (!result || result.ok !== true || !Array.isArray(result.guilds)) {
      sendJson(res, 502, { error: (result && typeof result.reason === "string" && result.reason) || "サーバーとボイスチャンネルの一覧を読めない" });
      return;
    }
    sendJson(res, 200, { guilds: result.guilds });
  }

  /**
   * 入る / 抜ける / 移る と、同じサーバーの VC の一覧（Discord モード Domain I・discord-mode.md §13.2・§13.3）。場の段は触らない
   * （頭のセッション・正本・判定・目・発火の予定・思い出しの係は持ったまま・場の記録を作り直さない = renewRecords を呼ばない）。
   *  - POST `{ action: "join" | "leave" | "move", channelId? }` → 200 snapshot。入る・移るの channelId は体験の client の guild（同じ
   *    サーバー）のボイスチャンネルだけ（形が違えば 400・ほかのサーバー / 文字やステージのチャンネル / 見つからなければ 404）。
   *    準備の discordChannelId は書き換えない。状態が合わない（もう VC にいるのに入る・どこにもいないのに抜ける / 移る・同じ VC へ
   *    移る・ほかの操作の途中）は 409。VC に入れない（時間切れ・権限など）・出口を作れないは 502（どの VC にもいない状態になる）。
   *  - GET → 200 `{ channels: [{ id, name, people, current }], guildName }`（Domain K のための口・id は応答にだけ・snapshot / ログには
   *    載せない）。guildName は体験の client の guild の名前（Domain K・パネルのサーバー名・取れなければ null）。
   *  - Discord の場が開いていない（閉じている・開きかけ・閉じかけ・配信の場）なら 409。Discord の入口が無ければ 503。
   * @param {import("node:http").IncomingMessage} req @param {import("node:http").ServerResponse} res @param {string} method
   */
  async function handleDiscordVc(req, res, method) {
    if (!discordExperience) {
      sendJson(res, 503, { error: DISCORD_EXPERIENCE_UNAVAILABLE_MESSAGE });
      return;
    }
    const isVenueOpen = venueOpenGate();
    const body = method === "POST" ? await readJsonBody(req) : {};
    const ops = venueExperience && venueExperience.kind === "discord" ? venueExperience.vc : null;
    if (!isVenueOpen() || !ops) {
      sendJson(res, 409, { error: DISCORD_VC_NOT_OPEN_MESSAGE, state: snapshot() });
      return;
    }
    if (method === "GET") {
      /** @type {any} */
      let listed = null;
      try {
        listed = ops.list ? await ops.list() : null;
      } catch {
        listed = null;
      }
      if (!isVenueOpen()) {
        sendJson(res, 409, { error: DISCORD_VC_NOT_OPEN_MESSAGE, state: snapshot() });
        return;
      }
      if (!listed || listed.ok !== true || !Array.isArray(listed.channels)) {
        sendJson(res, 502, { error: (listed && typeof listed.reason === "string" && listed.reason) || "ボイスチャンネルの一覧を読めない" });
        return;
      }
      sendJson(res, 200, { channels: listed.channels, guildName: typeof listed.guildName === "string" && listed.guildName ? listed.guildName : null });
      return;
    }
    const action = body && typeof body.action === "string" ? body.action : null;
    if (!action || !VENUE_VC_ACTIONS.includes(action)) {
      sendJson(res, 400, { error: "action は join / leave / move のどれか" });
      return;
    }
    /** @type {any} */
    let result;
    try {
      result =
        action === "join" ? await ops.join(body.channelId) : action === "move" ? await ops.move(body.channelId) : await ops.leave();
    } catch {
      result = { ok: false, code: "join", reason: "VC の操作の途中で想定外のエラー" };
    }
    if (result && result.ok === true) {
      sendJson(res, 200, snapshot());
      return;
    }
    const code = result && typeof result.code === "string" ? result.code : "join";
    const status = code === "shape" ? 400 : code === "channel" ? 404 : code === "join" || code === "outlet" ? 502 : 409;
    sendJson(res, status, { error: (result && typeof result.reason === "string" && result.reason) || "VC の操作ができない", state: snapshot() });
  }

  function venueOpenGate() {
    const generation = venueLifecycle.generation;
    const experience = venueExperience;
    return () => !closed && venueLifecycle.phase === "open" && experience === venueExperience && generation === venueLifecycle.generation;
  }

  /** @param {import("node:http").IncomingMessage} req @param {import("node:http").ServerResponse} res @param {string} method */
  async function handleDiscordChat(req, res, method) {
    const isVenueOpen = venueOpenGate();
    const body = method === "POST" ? await readJsonBody(req) : {};
    const chat = venueExperience?.chat;
    if (!isVenueOpen() || !chat) {
      sendJson(res, 409, { error: DISCORD_VC_NOT_OPEN_MESSAGE });
      return;
    }
    if (method === "GET") {
      const state = chat.list();
      sendJson(res, state ? 200 : 409, state ?? { error: DISCORD_VC_NOT_OPEN_MESSAGE });
      return;
    }
    const result = chat.select(body?.channelId);
    if (result?.ok) {
      sendJson(res, 200, result.state);
      return;
    }
    const status = result?.code === "shape" ? 400 : result?.code === "unreadable" ? 403 : result?.code === "save" ? 500 : 409;
    sendJson(res, status, { error: result?.reason ?? DISCORD_VC_NOT_OPEN_MESSAGE });
  }

  /**
   * POST の終えるを closeStream に渡す（/api/stream/stop と /api/ears/stop の共通）。記憶の最後の保存が終わってから
   * 閉じた状態を返す（その間は SSE の state が closing = 「記録中」を流す）。
   * @param {import("node:http").ServerResponse} res
   */
  async function handleStreamStop(res) {
    const result = await closeStream();
    sendJson(res, result.ok ? 200 : result.status, result.ok ? result.state : { error: result.error, state: result.state });
  }

  /**
   * Return the effective instruction response for the dedicated local API.
   * Instruction text intentionally has no other projection in the server.
   * 配信の組み直し Domain A: 鍵はロールの id（応答の `roleId`）。本文はロールの instructions.md。
   * @param {string} roleId
   */
  function conversationInstructionResponse(roleId) {
    if (!conversationInstructionHooks) throw new Error("conversation instruction control not available");
    const profile = conversationInstructionHooks.getProfile(roleId);
    if (!profile || typeof profile.body !== "string" || typeof profile.hasOverride !== "boolean") {
      throw new Error("conversation instruction profile is invalid");
    }
    const revision = conversationInstructionHooks.getRevision();
    if (!Number.isInteger(revision) || revision < 0) throw new Error("conversation instruction revision is invalid");
    return {
      ok: true,
      roleId,
      instruction: profile.body,
      isOverride: profile.hasOverride,
      revision,
      ...(typeof conversationInstructionHooks.getSoulSkills === "function" ? { soulSkills: readSoulSkills() } : {})
    };
  }

  /**
   * 魂が足す教えの一覧（読むだけの表示用）。読めない・形が違うものは落とす（会話指示の読み書きは止めない）。
   * @returns {Array<{ name: string; path: string; body: string }>}
   */
  function readSoulSkills() {
    try {
      const list = /** @type {any} */ (conversationInstructionHooks).getSoulSkills();
      if (!Array.isArray(list)) return [];
      return list
        .filter(
          (skill) =>
            skill &&
            typeof skill.name === "string" &&
            typeof skill.path === "string" &&
            typeof skill.body === "string" &&
            skill.body.trim().length > 0
        )
        .map((skill) => ({ name: skill.name, path: skill.path, body: skill.body }));
    } catch {
      return [];
    }
  }

  function remoteVenueStatus() {
    const role = discordVenueOptions?.role;
    let chat = null;
    if (venueLifecycle.phase === "open") {
      try {
        chat = discordExperience?.chat?.list();
      } catch {
        // A chat observation failure must not prevent the venue from closing.
      }
    }
    const selected = chat?.channels?.find((/** @type {any} */ channel) => channel.id === chat.selectedId);
    return {
      venueId: remoteVenue?.id,
      stream: snapshot().stream,
      voice: venueLifecycle.phase === "open" && !remoteVcRunning ? discordExperience?.vc?.current?.() ?? null : null,
      starting: remoteStartRunning,
      role: role ? { id: role.id, name: role.name.display, model: role.brain } : null,
      chat: chat ? {
        selectedId: chat.selectedId, selectedName: selected?.name ?? null,
        selection: chat.selectionStatus, intent: chat.intentStatus,
        listening: Boolean(chat.selectedId && chat.selectionStatus === "available" && chat.intentStatus === "enabled")
      } : null,
      closing: remoteClosing?.finishing || remoteClosing?.running ? "in-progress" : remoteClosing?.error ? "failed" : null,
      closeError: remoteClosing?.error,
      retryable: remoteClosing?.error ? !remoteClosing?.blocked : null
    };
  }

  const remoteClosing = remoteVenue ? createRemoteVenueClose({
    ...venueClosingOperations,
    broadcastState,
    hasFailedOpening: () => remoteStartClaimed && Boolean(venueLifecycle.error),
    closeFailedEntrance: () => discordExperience?.closeEntrance(
      { hadEars: false, shutdown: true, retainGuildLease: true }, venueControlContext()
    ),
    errMessage,
    remoteVenue,
    saveRecording(role, transcript, previous) {
      if (role.hooks?.saveFinal) return saveRoleRecording(role, role.hooks.saveFinal, transcript, previous);
    },
    venueLifecycle,
    venueRoleList
  }) : null;

  async function handleRemoteVenueStart(req, res, url) {
    if (remoteStartClaimed || remoteClosing?.finishing) return sendJson(res, 409, { error: "このプロセスには開場操作が発行済みです" });
    remoteStartClaimed = true;
    remoteStartRunning = true;
    try {
      await handleStreamStart(req, res, url, true);
    } finally {
      remoteStartRunning = false;
    }
  }

  async function handleRemoteVenueLeave(res) {
    if (remoteVcRunning || venueLifecycle.phase !== "open") return sendJson(res, 409, { error: "場または VC を操作中です" });
    if (venueConnectionStatus() === "outside") return sendJson(res, 200, remoteVenueStatus());
    remoteVcRunning = true;
    try {
      const result = await discordExperience?.vc?.leave();
      if (!result?.ok || venueConnectionStatus() !== "outside") {
        return sendJson(res, 502, { error: result?.reason ?? "VC 退出を確認できません", state: remoteVenueStatus() });
      }
      return sendJson(res, 200, remoteVenueStatus());
    } finally {
      remoteVcRunning = false;
    }
  }

  function handleRemoteVenueClose(res) {
    if (remoteClosing?.blocked) return sendJson(res, 409, remoteVenueStatus());
    if (remoteStartRunning || venueLifecycle.phase === "opening" || remoteVcRunning) return sendJson(res, 409, { error: "場または VC を操作中です" });
    if (!remoteClosing?.running && !remoteClosing?.finishing) {
      res.once("finish", () => {
        void remoteClosing?.finishRemoteVenue().catch(() => remoteClosing.failProcessExit());
      });
    }
    return sendJson(res, 202, { venueId: remoteVenue?.id, closing: "in-progress" });
  }

  // ── HTTP ルーティング ─────────────────────────────────────────────

  const server = createCockpitHttpServer({
    reservedServer: options.reservedServer,
    host,
    isClosed: () => closed,
    remote: remoteVenue ? {
      id: remoteVenue.id,
      getBoundPort: () => boundPort,
      status: remoteVenueStatus,
      start: handleRemoteVenueStart,
      leave: handleRemoteVenueLeave,
      close: handleRemoteVenueClose
    } : null,
    assets,
    openSse: sse.openSse,
    snapshot,
    operations: {
      handleStreamStart,
      handleStreamStop,
      handleStreamSttEngine,
      handleStreamOcrEnabled,
      handleDirectAudio,
      handleWindowAudio,
      handleDiscordPrep,
      handleDiscordCatalog,
      handleDiscordVc,
      handleDiscordChat,
      handleDiscordVisionTarget,
      handleConversationInstruction,
      handleDevices,
      handleManualFire,
      handleWindows,
      handleVisionTarget,
      handleVisionHistory,
      handleVisualIntuition,
      handleVoiceIntuition,
      handleScreenGaze,
      handleLongTermIntuition,
      handleVisionFire,
      handleAudioDevices,
      handleAudioDevice,
      handleSelfFire,
      handleBargeIn,
      handleVerbosity,
      handleSpeakStart,
      handleCommentBusy,
      handleKill,
      handleSelectRole,
      handleEditRole,
      handleChannel,
      handleChatConnect,
      handleChatSource,
      handleChatDisconnect,
      handleCompactThreshold,
      handleCodexFast,
      handleMemoryRecord,
      handleShortTermMemoryReset
    }
  });

  async function handleConversationInstruction(req, res, method, conversationRoute) {
    if (!conversationInstructionHooks) {
      sendJson(res, 503, { error: "conversation instruction control not available" });
      return;
    }
    // 配信の組み直し Domain A: 鍵はロールの id（形を確かめ、hooks が知らないロールは断る）。
    let brainId;
    try {
      brainId = decodeURIComponent(conversationRoute[1]);
    } catch {
      sendJson(res, 400, { error: "invalid conversation instruction role id" });
      return;
    }
    const knownRole =
      isRoleId(brainId) &&
      (typeof conversationInstructionHooks.isKnownId !== "function" || conversationInstructionHooks.isKnownId(brainId) === true);
    if (!knownRole) {
      sendJson(res, 400, { error: "invalid conversation instruction role id" });
      return;
    }
    if (method === "GET") {
      try {
        sendJson(res, 200, conversationInstructionResponse(brainId));
      } catch {
        sendJson(res, 500, { error: "failed to read conversation instruction" });
      }
      return;
    }
    // 配信の組み直し Domain E: 性格の指示はロールの持ち物。場の途中は書き換えない（POST /api/role/edit と同じ 409）。
    if (venueLifecycle.phase !== "closed") {
      sendJson(res, 409, { error: "配信の途中は性格の指示を直せない（配信を終えてから直す）" });
      return;
    }
    if (method === "PUT") {
      const parsed = await readJsonBodyStrict(req);
      if (!parsed.ok) {
        sendJson(res, 400, { error: "malformed JSON body" });
        return;
      }
      const instruction = parsed.value.instruction;
      if (typeof instruction !== "string") {
        sendJson(res, 400, { error: "instruction must be a string" });
        return;
      }
      if (instruction.trim().length === 0) {
        sendJson(res, 400, { error: "instruction must not be empty" });
        return;
      }
      try {
        const persisted = await conversationInstructionHooks.save(brainId, instruction);
        if (persisted !== true) throw new Error("instruction persistence failed");
        sendJson(res, 200, conversationInstructionResponse(brainId));
      } catch {
        // Do not expose the instruction or persistence path. The hook advances revision only after durable
        // persistence, so a failed save cannot invalidate the existing session.
        sendJson(res, 500, { error: "failed to persist conversation instruction" });
      }
      return;
    }
    try {
      const persisted = await conversationInstructionHooks.reset(brainId);
      if (persisted !== true) throw new Error("instruction persistence failed");
      sendJson(res, 200, conversationInstructionResponse(brainId));
    } catch {
      sendJson(res, 500, { error: "failed to reset conversation instruction" });
    }
  }

  async function handleDevices(res) {
    const result = await enumerateDevicesImpl({ inputFormat });
    sendJson(res, 200, {
      devices: result.devices,
      inputFormat: result.inputFormat,
      lastDevice: await resolveLastDevice(),
      error: result.error
    });
  }

  async function handleManualFire(res) {
    if (!fireOrchestrator) {
      // 未注入（S2.5 単体で立てた等）: 発火は使えない。S2.5 テストはここを叩かない = 無退行。
      sendJson(res, 503, { error: "fire not available" });
      return;
    }
    // 配信の組み直し Domain E: 場が開いていない間の手動の発火は断る（頭のセッションは「配信を始める」で作る）。
    if (refuseManualFireOutsideStream(res, { vision: false })) return;
    // busy 保護は orchestrator の状態機械が担う（2 発目は即 reason:"busy"）。
    // きっかけ = 手動（操縦席のボタン・AHK のホットキー）。
    const result = await trackFire({ cause: { type: "manual", vision: false } });
    // accepted（発火成功）は 202・busy/empty/ears-not-running/error は 200 に {fired:false,...}。
    const status = /** @type {any} */ (result).fired ? 202 : 200;
    sendJson(res, status, { ...result, state: /** @type {any} */ (result).state ?? fireOrchestrator.getState() });
  }

  async function handleWindows(res) {
    // S5「目が開く」: 対象ウインドウ選択用の一覧取得（実 PowerShell を起動しうる・棚卸し §3-4）。
    const result = await listWindowsImpl();
    if (result && Array.isArray(/** @type {any} */ (result).windows)) {
      sendJson(res, 200, { windows: /** @type {any} */ (result).windows, error: null });
    } else {
      const err = /** @type {any} */ (result) && /** @type {any} */ (result).error;
      sendJson(res, 200, { windows: [], error: err ? err.message ?? String(err) : "unknown error" });
    }
  }

  async function handleVisionTarget(req, res) {
    if (typeof onSetVisionTarget !== "function") {
      // 未注入（S2.5/S3/S4 単体で立てた等）: 視覚発火の対象設定は使えない。
      sendJson(res, 503, { error: "vision target control not available" });
      return;
    }
    const body = await readJsonBody(req);
    // 窓の検索は完全一致。空白だけなら解除し、実タイトルの前後の空白は保持する。
    const title = normalizeWindowTitle(body.title);
    // タイトル自体はここに保持/ログしない。フックへ橋渡しし、state は visionTargetStatus() だけを載せる
    // （責務境界: cockpit-server は永続化実体を知らない・Channel URL と同型）。
    const selection = readSelection(body);
    if (selection === false) return sendJson(res, 400, { error: "窓の識別情報が不正です" });
    await onSetVisionTarget(title, selection?.processName);
    if (streamSelection !== selection) gameDialogueOcr?.setSource(null, null, false);
    streamSelection = selection;
    syncVisualSources();
    broadcastState();
    sendJson(res, 200, snapshot());
  }

  async function handleVisualIntuition(req, res) {
    if (req.method === "POST") {
      const input = await readJsonBodyStrict(req);
      const { venue, enabled } = input.ok ? input.value : {};
      if ((venue !== "stream" && venue !== "discord") || typeof enabled !== "boolean") {
        return sendJson(res, 400, { error: "直感の設定を読み取れない" });
      }
      if (!settings.setVisualIntuitionEnabled) return sendJson(res, 503, { error: "直感の設定を保存できない" });
      try {
        if (settings.setVisualIntuitionEnabled(venue, enabled) !== true) {
          return sendJson(res, 500, { error: "直感の設定を保存できない" });
        }
      } catch {
        return sendJson(res, 500, { error: "直感の設定を保存できない" });
      }
      visualIntuition[venue] = enabled;
      visualIntuitionRevision = Math.max(Date.now(), visualIntuitionRevision + 1);
      syncVisualIntuition();
      broadcastState();
    }
    sendJson(res, 200, { visualIntuition: { ...visualIntuition }, visualIntuitionRevision });
  }

  async function handleVoiceIntuition(req, res) {
    if (req.method === "POST") {
      const input = await readJsonBodyStrict(req);
      const { venue, level } = input.ok ? input.value : {};
      if ((venue !== "stream" && venue !== "discord") || !validVoiceLevel(level)) {
        return sendJson(res, 400, { error: "声の直感の設定を読み取れない" });
      }
      if (!settings.setVoiceIntuitionLevel) return sendJson(res, 503, { error: "声の直感の設定を保存できない" });
      try {
        if (settings.setVoiceIntuitionLevel(venue, level) !== true) {
          return sendJson(res, 500, { error: "声の直感の設定を保存できない" });
        }
      } catch {
        return sendJson(res, 500, { error: "声の直感の設定を保存できない" });
      }
      voiceIntuition[venue] = level;
      voiceIntuitionRevision = Math.max(Date.now(), voiceIntuitionRevision + 1);
      syncVisualIntuition();
      broadcastState();
    }
    sendJson(res, 200, { voiceIntuition: { ...voiceIntuition }, voiceIntuitionRevision });
  }

  async function handleScreenGaze(req, res) {
    if (req.method === "POST") {
      const input = await readJsonBodyStrict(req);
      const { venue, enabled } = input.ok ? input.value : {};
      if ((venue !== "stream" && venue !== "discord") || typeof enabled !== "boolean") {
        return sendJson(res, 400, { error: "視線の設定を読み取れない" });
      }
      if (!settings.setScreenGazeEnabled) return sendJson(res, 503, { error: "視線の設定を保存できない" });
      try {
        if (settings.setScreenGazeEnabled(venue, enabled) !== true) {
          return sendJson(res, 500, { error: "視線の設定を保存できない" });
        }
      } catch {
        return sendJson(res, 500, { error: "視線の設定を保存できない" });
      }
      screenGaze[venue] = enabled;
      screenGazeRevision = Math.max(Date.now(), screenGazeRevision + 1);
      syncVisualIntuition();
      broadcastState();
    }
    sendJson(res, 200, { screenGaze: { ...screenGaze }, screenGazeRevision });
  }

  async function handleLongTermIntuition(req, res) {
    if (req.method === "POST") {
      const input = await readJsonBodyStrict(req);
      const status = input.ok ? longTermControl.save(input.value, settings.setLongTermIntuitionSettings?.bind(settings)) : 400;
      if (status !== 200) return sendJson(res, status, {
        error: status === 400 ? "長期的直観の設定を読み取れない" : "長期的直観の設定を保存できない"
      });
      longTermVenue?.sync();
    }
    sendJson(res, 200, longTermControl.snapshot());
  }

  async function handleVisionHistory(req, res) {
    if (req.method === "POST") {
      if (!settings.setVisionHistory) return sendJson(res, 503, { error: "画面履歴を保存できない" });
      const input = await readJsonBodyStrict(req);
      if (!input.ok) {
        return sendJson(res, 400, { error: "画面履歴の設定を読み取れない" });
      }
      const next = normalizeVisionHistorySettings(input.value);
      try {
        settings.setVisionHistory(next);
      } catch {
        return sendJson(res, 500, { error: "画面履歴を保存できない" });
      }
      visionHistorySettings = next;
      syncVisionHistory();
      broadcastState();
    }
    sendJson(res, 200, { visionHistory: visionHistorySettings });
  }

  async function handleVisionFire(req, res) {
    if (!fireOrchestrator) {
      // 未注入（S2.5/S3/S4 単体で立てた等）: 発火は使えない。既存 /api/fire と同型の 503。
      sendJson(res, 503, { error: "fire not available" });
      return;
    }
    // 配信の組み直し Domain E: 場が開いていない間の手動の発火は断る（頭のセッションは「配信を始める」で作る）。
    if (refuseManualFireOutsideStream(res, { vision: true })) return;
    // busy 保護は orchestrator の状態機械が担う（通常 Fire と共有・2 発目は即 reason:"busy"）。
    const result = await trackFire({ vision: true, cause: { type: "manual", vision: true } });
    // accepted（発火成功）は 202・busy/no-target/capture-failed/empty/error は 200 に {fired:false,...}。
    const status = /** @type {any} */ (result).fired ? 202 : 200;
    sendJson(res, status, { ...result, state: /** @type {any} */ (result).state ?? fireOrchestrator.getState() });
  }

  async function handleAudioDevices(res) {
    // S6「会話が続く」: 出力デバイス選択用の一覧取得（実 PowerShell を起動しうる・GET /api/windows の写経）。
    const result = await listAudioDevicesImpl();
    if (result && Array.isArray(/** @type {any} */ (result).devices)) {
      sendJson(res, 200, { devices: /** @type {any} */ (result).devices, error: null });
    } else {
      const err = /** @type {any} */ (result) && /** @type {any} */ (result).error;
      sendJson(res, 200, { devices: [], error: err ? err.message ?? String(err) : "unknown error" });
    }
  }

  async function handleAudioDevice(req, res) {
    if (typeof onSetAudioDevice !== "function") {
      // 未注入（S2.5〜S5 単体で立てた等）: 出力デバイス設定は使えない。
      sendJson(res, 503, { error: "audio device control not available" });
      return;
    }
    const body = await readJsonBody(req);
    const raw = typeof body.name === "string" ? body.name.trim() : "";
    const name = raw.length > 0 ? raw : null; // 空 = クリア（既定デバイスへ）。
    // デバイス名自体はここに保持/ログしない。フックへ橋渡しし、state は audioDeviceStatus() だけを
    // 載せる（責務境界: cockpit-server は永続化・常駐プレイヤーの再起動実体を知らない）。
    await onSetAudioDevice(name);
    broadcastState();
    sendJson(res, 200, snapshot());
  }

  async function handleSelfFire(req, res) {
    // S6「会話が続く」: 自発発火 ON/OFF の永続トグル継ぎ目（Domain C が用意した setSelfFireEnabled を
    // HTTP から叩く）。scheduler 未生成（orchestrator 未注入）なら 503（手動 Fire は無関係・生きたまま）。
    if (!fireScheduler) {
      sendJson(res, 503, { error: "self-fire control not available" });
      return;
    }
    const scope = discordVenueOptions;
    const body = await readJsonBody(req);
    if (scope !== discordVenueOptions) {
      sendJson(res, 409, { error: "操作中に場が切り替わりました" });
      return;
    }
    const enabled = body.enabled === true;
    const selfFireBefore = effectiveSelfFire();
    setSelfFireEnabled(enabled);
    // Discord モード Domain H: つまみの切り替えを記録へ（前後の真偽だけ）。
    reportControl({ control: "self-fire", from: selfFireBefore, to: effectiveSelfFire() });
    if (!discordVenueOptions && typeof onSetSelfFireEnabled === "function") {
      try {
        await onSetSelfFireEnabled(fireScheduler.isEnabled());
      } catch {
        // 永続化失敗は操作を止めない（onSetVisionTarget と同型の失敗寛容）。
      }
    }
    broadcastState();
    sendJson(res, 200, snapshot());
  }

  async function handleBargeIn(req, res) {
    // 「朗読と合いの手」: barge-in ON/OFF の永続トグル継ぎ目（POST /api/self-fire の写経）。
    // gate 未生成（orchestrator.interrupt 未対応）なら 503（既存 barge-in 結線は無関係・生きたまま）。
    if (!bargeInGate) {
      sendJson(res, 503, { error: "barge-in control not available" });
      return;
    }
    const body = await readJsonBody(req);
    const enabled = body.enabled === true;
    const bargeInBefore = bargeInGate.isEnabled();
    bargeInGate.setEnabled(enabled);
    // Discord モード Domain H: つまみの切り替えを記録へ（前後の真偽だけ）。
    reportControl({ control: "barge-in", from: bargeInBefore, to: bargeInGate.isEnabled() });
    if (typeof onSetBargeInEnabled === "function") {
      try {
        await onSetBargeInEnabled(bargeInGate.isEnabled());
      } catch {
        // 永続化失敗は操作を止めない（onSetSelfFireEnabled と同型の失敗寛容）。
      }
    }
    broadcastState();
    sendJson(res, 200, snapshot());
  }

  async function handleVerbosity(req, res) {
    // 口数モードの切替継ぎ目（wave 計画「口数配線」§2 裁定 A・POST /api/self-fire の写経）。
    // scheduler 未生成（orchestrator 未注入）なら 503（自発発火制御と同型・生きたまま）。
    if (!fireScheduler) {
      sendJson(res, 503, { error: "verbosity control not available" });
      return;
    }
    const body = await readJsonBody(req);
    // 配信の組み直し 仕上げ・Undine の追認: 口数はロールの持ち物。場の途中（開きかけ・開いている・閉じかけ）は替えない
    // （POST /api/role/edit と同じ 409・何も変えない・設計 §3「ロールを固める」）。
    if (venueLifecycle.phase !== "closed") {
      sendJson(res, 409, { error: "配信の途中は口数を替えられない（ロールの持ち物・配信を終えてから直す）", state: snapshot() });
      return;
    }
    const mode = body.mode;
    // self-fire は boolean 強制だが、verbosity は妥当な mode（quiet/normal/chatty）を要求する
    // （無効入力を早期に弾く・防御的）。
    if (typeof mode !== "string" || (mode !== "quiet" && mode !== "normal" && mode !== "chatty")) {
      sendJson(res, 400, { error: "invalid verbosity mode" });
      return;
    }
    fireScheduler.setVerbosity(mode);
    if (onSetVerbosity) {
      try {
        await onSetVerbosity(fireScheduler.getVerbosity());
      } catch {
        // 永続化失敗は操作を止めない（onSetSelfFireEnabled と同型の失敗寛容）。
      }
    }
    broadcastState();
    sendJson(res, 200, snapshot());
  }

  async function handleSpeakStart(req, res) {
    // 話し始めの方式（従来 / speak-now）の切替継ぎ目（speak-now 合意 §5・POST /api/verbosity の写経）。
    // scheduler 未生成（orchestrator 未注入）なら 503。
    if (!fireScheduler) {
      sendJson(res, 503, { error: "speak-start control not available" });
      return;
    }
    const body = await readJsonBody(req);
    // Discord モード Domain F: Discord の場では話し始めは speak-now に固定（選べない）。何も変えない（ロールの保存値も書かない）。
    if (venueFixesSpeakNow()) {
      sendJson(res, 409, { error: DISCORD_SPEAK_START_FIXED_MESSAGE, state: snapshot() });
      return;
    }
    // 配信の組み直し 仕上げ: 話し始めもロールの持ち物（POST /api/verbosity と同じ 409・何も変えない）。
    if (venueLifecycle.phase !== "closed") {
      sendJson(res, 409, { error: "配信の途中は話し始めを替えられない（ロールの持ち物・配信を終えてから直す）", state: snapshot() });
      return;
    }
    const mode = body.mode;
    if (mode !== "classic" && mode !== "speak-now") {
      sendJson(res, 400, { error: "invalid speak-start mode" });
      return;
    }
    applySpeakStartMode(mode);
    if (onSetSpeakStartMode) {
      try {
        await onSetSpeakStartMode(speakStartMode);
      } catch {
        // 永続化失敗は操作を止めない（onSetVerbosity と同型の失敗寛容）。
      }
    }
    broadcastState();
    sendJson(res, 200, snapshot());
  }

  async function handleCommentBusy(req, res) {
    // 忙しい間に届いたコメントの扱い（あとで拾う / 見逃す）の切替継ぎ目（コメント反応の合意 §2・
    // POST /api/speak-start の写経）。scheduler 未生成（orchestrator 未注入）なら 503。
    if (!fireScheduler) {
      sendJson(res, 503, { error: "comment-busy control not available" });
      return;
    }
    const body = await readJsonBody(req);
    const policy = body.policy;
    if (!COMMENT_BUSY_POLICIES.includes(policy)) {
      sendJson(res, 400, { error: "invalid comment-busy policy" });
      return;
    }
    commentBusyPolicy = policy;
    // 見逃すへ切り替えたら、取っておいたコメントも捨てる（以後は忙しい間のコメントを判定しない）。
    if (commentBusyPolicy === "drop" && commentReact) commentReact.reset();
    if (onSetCommentBusyPolicy) {
      try {
        await onSetCommentBusyPolicy(commentBusyPolicy);
      } catch {
        // 永続化失敗は操作を止めない（onSetSpeakStartMode と同型の失敗寛容）。
      }
    }
    broadcastState();
    sendJson(res, 200, snapshot());
  }

  async function handleKill(req, res) {
    // S8「キルスイッチ」: 全発火 OFF + 声の即切断（POST /api/fire の :798 と同型のゲート・orchestrator が
    // 要る）。キル状態の正本はサーバ側（この関数を囲む `killed` 変数）にあり、ここが唯一の書き手。
    if (!fireOrchestrator) {
      sendJson(res, 503, { error: "kill control not available" });
      return;
    }
    const body = await readJsonBody(req);
    // トグル禁止・明示 boolean のみ受理する（誤 POST での意図しない反転を避ける・verbosity の mode
    // 検証 :909-912 と同型の早期防御）。
    if (typeof body.killed !== "boolean") {
      sendJson(res, 400, { error: "killed must be a boolean" });
      return;
    }
    const killedBefore = killed;
    killed = body.killed; // 正本更新。
    syncVisualIntuition();
    if (killed) visualThinking?.cancel();
    if (killed !== killedBefore) {
      longTermVenue?.sync("killed");
      longTermControl.syncKilledVenue(killed && venueLifecycle.phase === "open" ? venueExperience?.kind : null);
      if (killed) neutral?.close();
      else openNeutral(true);
    }
    // Discord モード Domain H: つまみの切り替えを記録へ（前後の真偽だけ）。
    reportControl({ control: "kill", from: killedBefore, to: killed });
    // orchestrator へ遷移時伝播（best-effort・onSetSelfFireEnabled :887-893 と同型の失敗寛容）。
    // POST /api/kill は fire() の Promise には一切依存しない（kill 中の再生を barge-in と見分けられない
    // ため・レスポンス正本は snapshot + kill() 自身の戻り値のみ・domain-a.md 申し送り）。
    try {
      if (killed) {
        await fireOrchestrator.kill();
      } else {
        fireOrchestrator.revive();
      }
    } catch {
      // best-effort（失敗しても操作は止めない・killed フラグはサーバ側で既に反映済み）。
    }
    broadcastState();
    if (!killed) deliverLocalTaskResult();
    if (!killed) wakeIntuitions();
    sendJson(res, 200, snapshot());
  }

  async function handleSelectRole(req, res) {
    // 配信の組み直し Domain A: ロールの選択の継ぎ目（旧 POST /api/brain の置き換え・POST /api/verbosity の写経）。
    // ロールの中身・永続化・頭のホットスワップは cockpit.mjs の onSetRole が担う（責務境界: cockpit-server は
    // ロールの中身を知らない）。未注入（S2.5 単体等）なら 503。
    if (typeof onSetRole !== "function") {
      sendJson(res, 503, { error: "role control not available" });
      return;
    }
    const body = await readJsonBody(req);
    // トグル禁止・明示値のみ受理する（形はロールの id・中身の有無は onSetRole が答える）。
    if (!isRoleId(body.role)) {
      sendJson(res, 400, { error: "invalid role" });
      return;
    }
    // 場の途中でロールは替えない（stream-restructure.md §2.1・§3「ロールを固める」）。配信の組み直し Domain D: 場が
    // 開いている間・開きかけ・閉じかけ（記録中）は断る（名前・声・口数・記憶の置き場が配信の途中で替わらないように）。
    if (venueLifecycle.phase !== "closed") {
      sendJson(res, 409, { error: "配信の途中はロールを替えられない（配信を終えてから選ぶ）", state: snapshot() });
      return;
    }
    /** @type {any} */
    let result;
    try {
      result = await onSetRole(body.role);
    } catch (error) {
      result = { ok: false, reason: `ロールを選べない（${errMessage(error)}）` };
    }
    if (!result || result.ok !== true) {
      sendJson(res, 400, { error: (result && typeof result.reason === "string" && result.reason) || "unknown role" });
      return;
    }
    applyRoleResult(result);
    broadcastState();
    sendJson(res, 200, snapshot());
  }

  async function handleEditRole(req, res, pathname) {
    // 配信の組み直し Domain E: ロールの編集（今のロール）と、今のロールを写して新しいロールを作る口。中身の確かめと
    // 永続化は cockpit.mjs（onUpdateRole / onCreateRole）。場の途中はロールの持ち物を替えない（POST /api/role と同じ 409）。
    const isEdit = pathname === "/api/role/edit";
    const hook = isEdit ? onUpdateRole : onCreateRole;
    if (!hook) {
      sendJson(res, 503, { error: "role edit not available" });
      return;
    }
    const parsed = await readJsonBodyStrict(req);
    if (!parsed.ok || !parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value)) {
      sendJson(res, 400, { error: "malformed JSON body" });
      return;
    }
    if (venueLifecycle.phase !== "closed") {
      sendJson(res, 409, { error: "配信の途中はロールを直せない（配信を終えてから直す）", state: snapshot() });
      return;
    }
    const body = /** @type {Record<string, any>} */ (parsed.value);
    if (!isEdit) {
      if (!isRoleId(body.id)) {
        sendJson(res, 400, { error: "ロールの id は英小文字で始まる 32 字までの英小文字・数字・-（Windows の予約名は使えない）" });
        return;
      }
      if (body.name != null && typeof body.name !== "string") {
        sendJson(res, 400, { error: "invalid role name" });
        return;
      }
    }
    /** @type {any} */
    let result;
    try {
      result = isEdit
        ? await /** @type {any} */ (hook)(body)
        : await /** @type {any} */ (hook)({ id: body.id, name: typeof body.name === "string" ? body.name : null });
    } catch (error) {
      sendJson(res, 500, { error: `ロールを書けない（${errMessage(error)}）` });
      return;
    }
    if (!result || result.ok !== true) {
      const reason = (result && typeof result.reason === "string" && result.reason) || "ロールを直せない";
      sendJson(res, result && result.conflict === true ? 409 : 400, { error: reason });
      return;
    }
    applyRoleResult(result);
    broadcastState();
    sendJson(res, 200, snapshot());
  }

  async function handleChannel(req, res) {
    if (typeof onSetChannelUrl !== "function") {
      // 未注入（S2.5 単体で立てた等）: channel 制御は使えない。
      sendJson(res, 503, { error: "channel control not available" });
      return;
    }
    const body = await readJsonBody(req);
    const raw = typeof body.url === "string" ? body.url.trim() : "";
    const url = raw.length > 0 ? raw : null; // 空 = クリア（未設定へ）。
    // URL 自体はここに保持/ログしない（token を含む）。フックへ橋渡しし、state は redact 済みの
    // channelStatus() だけを載せる（責務境界: cockpit-server は channel の中身を知らない）。
    await onSetChannelUrl(url);
    broadcastState();
    sendJson(res, 200, snapshot());
  }

  async function handleChatConnect(req, res) {
    // S7「視聴者が混ざる」: 実チャット器官を Connect（POST 駆動遅延起動・ear-pipeline の流儀）。
    if (typeof chatClientFactory !== "function") {
      // 未注入（S2.5〜S6 単体で立てた等）: チャット合流は使えない（POST /api/fire と同型の 503）。
      sendJson(res, 503, { error: "chat not available" });
      return;
    }
    const body = await readJsonBody(req);
    // Discord モード Domain G（F の追認 (2)）: Discord の場（開きかけ・開いている・閉じかけ）の間は Connect を断る（Discord の場には
    // コメントが無い・設計 §4.3）。何も変えない。画面も Discord の場の間は Connect を出さない。
    if (discordVenueActive()) {
      sendJson(res, 409, { error: DISCORD_CHAT_CONNECT_REFUSED_MESSAGE, state: snapshot() });
      return;
    }
    // 配信の組み直し 仕上げ（全体の突き合わせの持ち越し 2）: 場の開きかけ・閉じかけの間は Connect を断る（閉じかけの
    // 間につないだ器官が場の外に残り、次の場へ持ち込まれるのを防ぐ）。何も変えない。開いている間に押されたら、後ろでつないでいる
    // 始める 7 のつなぎより押した方を優先する（後ろのつなぎは黙って捨てる・startChatForStream）。
    // 閉じている間と開いている間は今のまま通す（YouTube の欄は場が開いている間も触れる・設計 §3）。
    if (venueLifecycle.phase === "opening" || venueLifecycle.phase === "closing") {
      sendJson(res, 409, { error: streamBusyMessage(), state: snapshot() });
      return;
    }
    const raw = typeof body.source === "string" ? body.source.trim() : "";
    if (raw.length === 0) {
      // Connect には配信 source が要る（空はクリアではなくエラー・停止は disconnect で行う）。
      sendJson(res, 400, { error: "chat source is required (stream URL / video ID / channel /live URL)." });
      return;
    }
    try {
      await youtubeComments.connect(raw);
    } catch (error) {
      // 器官生成/start の想定外 throw（factory 自体の throw 等）。器官内エラーは Domain A が診断へ
      // 落とすので通常ここには来ないが、防波堤として畳んで正直に返す（盲目の「接続済み」を残さない）。
      youtubeComments.fold();
      sendJson(res, 500, { error: `chat connect failed: ${errMessage(error)}`, state: snapshot() });
      return;
    }
    broadcastState();
    sendJson(res, 200, snapshot());
  }

  async function handleChatSource(req, res) {
    // 配信の組み直し 仕上げ（体験の素描 場面 3: 「URL を入れるだけで、Connect は配信を始めるがやる」）: YouTube の欄に
    // 入れた source を保存し、この起動で入れたことを覚える（つなぎはしない・つなぐのは「配信を始める」か Connect）。
    // 空（または null）は「つながない」: 保存した値を消し、覚えたことも消す。場のどの状態でも通す（欄は場の間も触れる）。
    const body = await readJsonBody(req);
    if (body.source !== null && typeof body.source !== "string") {
      sendJson(res, 400, { error: "chat source must be a string (or null to clear)." });
      return;
    }
    const raw = typeof body.source === "string" ? body.source.trim() : "";
    const source = raw.length > 0 ? raw : null;
    const saving = youtubeComments.setSource(source);
    if (saving) await saving;
    broadcastState();
    sendJson(res, 200, snapshot());
  }

  function handleChatDisconnect(res) {
    // 稼働中のチャット器官を停止して畳む（冪等・器官が無くても 200）。配信の組み直し 仕上げ: 自分で切った source は
    // 次の「配信を始める」でつなぎ直さない（この起動で入れたことを忘れる・欄の値と保存した値はそのまま）。
    youtubeComments.disconnect();
    broadcastState();
    sendJson(res, 200, snapshot());
  }

  async function handleCompactThreshold(req, res) {
    // 圧縮を始める大きさの変更継ぎ目（POST /api/barge-in の写経）。保存 + 走っている compactor の差し替えは
    // cockpit.mjs の onSetCompactThresholdTokens が担う。未注入なら 503。値は整数で 5 万〜45 万だけ受ける。
    if (typeof onSetCompactThresholdTokens !== "function") {
      sendJson(res, 503, { error: "compaction control not available" });
      return;
    }
    const body = await readJsonBody(req);
    const tokens = normalizeCompactThresholdTokens(body.tokens);
    if (tokens == null) {
      sendJson(res, 400, { error: "tokens must be an integer from 50000 to 450000" });
      return;
    }
    try {
      await onSetCompactThresholdTokens(tokens);
    } catch {
      // 永続化 / 差し替えの失敗は操作を止めない（onSetBargeInEnabled と同型の失敗寛容）。
    }
    broadcastState();
    sendJson(res, 200, snapshot());
  }

  async function handleCodexFast(req, res) {
    // ①の Codex の頭の fast の切り替え継ぎ目（POST /api/compact-threshold の写経）。保存と次の受理への反映は
    // cockpit.mjs の onSetCodexFastMode が担う（次の返事から効く・セッションは作り直さない）。未注入なら 503。
    if (typeof onSetCodexFastMode !== "function") {
      sendJson(res, 503, { error: "codex fast control not available" });
      return;
    }
    const body = await readJsonBody(req);
    // トグル禁止・明示の boolean だけ受ける（verbosity の mode 検証と同型）。
    if (typeof body.enabled !== "boolean") {
      sendJson(res, 400, { error: "enabled must be a boolean" });
      return;
    }
    try {
      await onSetCodexFastMode(body.enabled);
    } catch {
      // 永続化の失敗は操作を止めない（onSetCompactThresholdTokens と同型の失敗寛容）。
    }
    broadcastState();
    sendJson(res, 200, snapshot());
  }

  async function handleShortTermMemoryReset(req, res) {
    const reset = options.onResetShortTermMemory;
    if (!reset || !memoryStatusImpl) return sendJson(res, 503, { error: "短期記憶を操作できません" });
    if (req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json" ||
        (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`)) {
      return sendJson(res, 400, { error: "確認内容が正しくありません" });
    }
    const conflict = () => sendJson(res, 409, { error: "閉場後に対象のロールを確認し直してください" });
    const generation = venueLifecycle.generation;
    if (venueLifecycle.phase !== "closed") return conflict();
    const target = () => {
      const memory = /** @type {any} */ (memoryStatusImpl());
      const id = memory?.shortTerm?.roleId;
      if (memory?.recording || !isRoleId(id) || (memory.roleId != null && memory.roleId !== id)) return null;
      if (roleStatusImpl && /** @type {any} */ (roleStatusImpl())?.id !== id) return null;
      return id;
    };
    try {
      const before = target();
      if (before === null) return conflict();
      const body = await readJsonBodyStrict(req);
      if (!body.ok || !isRoleId(body.value.roleId) || body.value.confirmed !== true || Object.keys(body.value).length !== 2) {
        return sendJson(res, 400, { error: "対象のロールとリセットの確認が必要です" });
      }
      // リクエストを読み終えるまでに場やロールが変わり得る。ここから削除までは待たない。
      const id = body.value.roleId;
      if (closed || venueLifecycle.phase !== "closed" || generation !== venueLifecycle.generation ||
          before !== id || target() !== id) return conflict();
      if (reset(id)?.ok === true) {
        const memory = /** @type {any} */ (memoryStatusImpl());
        return sendJson(res, 200, { ok: true, shortTerm: memory.shortTerm });
      }
    } catch {
      // 保存先や元の例外は応答に含めない。
    }
    sendJson(res, 500, { error: "短期記憶をリセットできませんでした" });
  }

  async function handleMemoryRecord(res) {
    // 配信間記憶: 手動「今日を記録」継ぎ目。onMemoryRecord 未注入なら 503。
    if (typeof onMemoryRecord !== "function") {
      sendJson(res, 503, { error: "memory record control not available" });
      return;
    }
    // 配信の組み直し Domain D: 「今日を記録」は場が開いている間だけ（stream-restructure.md §3。閉じかけは「配信を終える」の
    // 最後の保存が走っている）。
    if (venueLifecycle.phase !== "open") {
      sendJson(res, 409, { error: "配信を始めている間だけ記録できる（記録は「配信を終える」でも行う）", state: snapshot() });
      return;
    }
    try {
      await onMemoryRecord();
    } catch {
      // 記録失敗（②書き出し役・コミットの失敗を含む）は 500 にせず握って続行する
      // （手動記録が失敗しても操縦席の他の操作を止めない・failure-tolerant）。
    }
    broadcastState();
    sendJson(res, 200, snapshot());
  }

  async function resolveLastDevice() {
    try {
      return (await settings.getLastDevice()) ?? null;
    } catch {
      return null;
    }
  }

  // ── 発火オーケストレータ（S3 Domain A・追加的結線）────────────────────────
  //
  //  未注入時は fireOrchestrator=null（POST /api/fire は 503・S2.5 は無退行）。注入時は cockpit が
  //  getBuffer（正本 = 場の会話の正本 venueTranscript）と broadcast フックを渡す。soul の発話行の正経路は
  //  orchestrator の onSoulTranscript フックで受け、既存 transcript イベント（speaker:"soul"）として
  //  broadcast する（domain-a.md ワイヤ契約 §）。
  //  注意（S3 追撃 domain-c）: soul も同じ正本に append される。耳ごとの口（makeEarTranscriptMouth）は
  //  speaker:"soul" を除外して二重放送を断つ（先頭ガード参照）。ここ（onSoulTranscript 経路）が soul の唯一の放送元。

  /**
   * soul の追記を既存 transcript イベントとして push（耳の onTranscript 経路とは別口）。
   *
   * 多頭化 Domain C（wave-plan §3・blocking #6 additive）: 2 点を additive で乗せる。
   *  - latencyMs: fire-orchestrator の processAskedReply（自然完了パス）が entry に乗せてきた実測値
   *    （asked.elapsedMs）をそのまま使う。NG ブロック/barge-in 中断等の entry には乗らないため null
   *    のまま＝従来どおり（後方互換）。
   *  - brain: Domain B が注入した brainStatus()（cockpit.mjs の currentBrain）から**今の**頭を読む。
   *    在庫（既知の近似・followup 記録済み）: 配信中に頭を切り替えた直後の in-flight 応答は「切替前の
   *    頭が生成した」が、この実装は broadcast 時点の brainStatus() を読むため、稀に札がズレうる
   *    （配信前選択が本線・切替は運用外という v0 裁定の下で許容）。
   */
  function broadcastSoulTranscript(entry) {
    const stats = venueTranscript ? venueTranscript.stats() : { appended: 0, discarded: 0 };
    const latencyMs = entry && typeof (/** @type {any} */ (entry).latencyMs) === "number"
      ? /** @type {any} */ (entry).latencyMs
      : null;
    const brain = typeof brainStatusImpl === "function" ? (brainStatusImpl()?.brain ?? null) : null;
    broadcast("transcript", {
      ...toWireEntry(entry),
      latencyMs,
      audioCtx: null,
      appended: stats.appended,
      discarded: stats.discarded,
      brain,
      // その返事を出した発火の番号（受理・推論の範囲・遅延と結ぶ・cockpit-glance-redesign.md §9）。
      fireId: entry && typeof (/** @type {any} */ (entry).fireId) === "number" ? /** @type {any} */ (entry).fireId : null
    });
  }

  /**
   * 1 返事の遅延（orchestrator の発火の中の区間）に、文字起こし（きっかけの配信者の行）と判定の区間を足して流す。
   * @param {any} inFire
   */
  function broadcastReplyLatency(inFire) {
    const cause = inFire && inFire.cause && typeof inFire.cause === "object" ? inFire.cause : null;
    const triggerSeq = cause && typeof cause.triggerSeq === "number" ? cause.triggerSeq : null;
    const record = composeReplyLatency(inFire, {
      transcribeMs: triggerSeq != null ? sttLatencyBySeq.get(triggerSeq) ?? null : null,
      judgeMs: cause && typeof cause.judgeLatencyMs === "number" ? cause.judgeLatencyMs : null,
      thresholds: latencyThresholds
    });
    const brain = typeof brainStatusImpl === "function" ? (brainStatusImpl()?.brain ?? null) : null;
    // voice = その返事を鳴らした声の engine の種類（遅延の TTS / 声の区間を engine ごとに見比べる材料・additive）。
    // stt = 文字起こしの方式（文字起こしの区間を方式ごとに見比べる材料・additive・応答の遅れの直し §2-5）。
    // serviceTier = その返事の turn/start に送った Codex の速さの段（fast の比較の材料・additive・送っていなければ null）。
    // bodyless = 体なしの返事の印（配信の組み直し Domain C・声の区間に器の往復が入らない・体があるときは付けない）。
    const payload = {
      ...record,
      vision: inFire?.vision === true,
      brain,
      voice: voice.engine ?? ttsEngine,
      stt: activeSttEngine(),
      serviceTier: typeof inFire?.serviceTier === "string" ? inFire.serviceTier : null,
      ...(inFire?.bodyless === true ? { bodyless: true } : {})
    };
    broadcast("latency", payload);
    if (onReplyLatency) {
      try {
        onReplyLatency(payload);
      } catch {
        // ログの失敗で発火を止めない。
      }
    }
  }

  /** @type {ReturnType<NonNullable<typeof options.fireOrchestratorFactory>> | null} */
  let fireOrchestrator = null;
  if (typeof options.fireOrchestratorFactory === "function") {
    fireOrchestrator = options.fireOrchestratorFactory({
      getBuffer: () => venueTranscript,
      getScreenRecorder: (buffer) => venueLifecycle.phase === "open" && buffer === venueTranscript
        ? reflectionWorkspace?.accept : undefined,
      canRequestRecall: (buffer) => venueLifecycle.phase === "open" && buffer === venueTranscript,
      ...(options.getLongTermMemoryPlace && {
        getRecallScope: (buffer) => longTermVenue?.recallScope(buffer) ?? null
      }),
      getDirectAudioInput,
      ...(windowAudio ? { getWindowAudioInput } : {}),
      getChatMaterials: (buffer) => buffer === venueTranscript && venueLifecycle.phase === "open" && venueExperience?.kind === "discord"
        ? venueExperience.getChatMaterials?.() ?? null
        : null,
      getTaskDocuments: (buffer) => options.localTaskRunner && buffer === venueTranscript
        ? getActiveVenueTaskResources()?.listDocuments().map(({ id, name, kind }) => ({ id, name, kind })) ?? null
        : null,
      getLocalTaskResults: (buffer) => {
        const resources = getActiveVenueTaskResources();
        const count = localTaskResults.length;
        if (buffer !== venueTranscript || !resources || !count) return null;
        return {
          text: "前に担当へ頼んだ作業から返事が届きました。以下は依頼と結果のデータです。" +
            "会話と話す相手に応じて、どう答えるか判断してください。\n" + JSON.stringify(localTaskResults),
          delivered: () => {
            if (getActiveVenueTaskResources() !== resources) return;
            localTaskResults.splice(0, count);
            localResultDeliveryCount++;
          }
        };
      },
      // soul の行に載せるロールの id と名前（Discord モード Domain A・discord-mode.md §3.2 a）。今のロールの identity から引く
      // （名前は判定に渡す名前 currentSoulName と同じ canonicalName・ロールの口が無ければ載せない）。正本にだけ残り、
      // ①②④・判定・放送には出ない（ロールが 1 つの間は整形が `soul: 本文` のまま）。
      getSoulSpeaker: () => {
        const identityFn = roleIdentityFn();
        if (!identityFn) return null;
        const identity = normalizeModelIdentity(identityFn());
        return { id: identity.id, name: identity.canonicalName };
      },
      onState: (state) => {
        broadcast("soul", { state });
        neutral?.refreshParticipation();
        // speak-now の相槌: 相槌の発火でチャッピーが喋り始めた時点を、相槌どうしの歯止めの数え始めにする
        // （backchannel.md §2）。この忙しさが明けたときの after-busy の判定も止まる。
        if (state === "speaking" && backchannelFirePending && speakNow) speakNow.markBackchannelSpoken();
        // speak-now: 喋り終わって手が空いたら、忙しい間の配信者の発言を 1 回判定する（合意 §3）。
        // fire() の Promise がまだ片付いていなければ、片付いた時点（trackFire）で改めて確かめる。
        if (state === "idle" && speakNow) speakNow.notifyIdle();
        // コメント反応: 忙しい間に取っておいたコメントを、手が空いたらまとめて判定する（合意 §2）。
        if (state === "idle" && commentReact) commentReact.notifyIdle();
        // 思い出しの係: 喋り終わって手が空いたら、届ける結果を片付ける（recall-flow.md §4）。
        if (state === "idle" && recallDesk) recallDesk.notifyIdle();
        if (state === "idle") wakeIntuitions();
        if (state === "speaking") {
          visualThinking?.speaking();
          longTermVenue?.thinking()?.speaking();
        }
      },
      onFire: (info) => {
        broadcast("fire", info);
        // Discord モード Domain H: orchestrator が受理しなかった発火（killed・busy・ears-not-running・empty-window・
        // vision-no-target）を記録の口へ（きっかけは種類だけ・コメントの id などは渡さない）。
        const fireInfo = /** @type {any} */ (info);
        if (fireInfo && fireInfo.accepted === false) {
          const cause = fireInfo.cause && typeof fireInfo.cause === "object" ? fireInfo.cause : null;
          reportFireRefused({
            cause: cause && typeof cause.type === "string" ? cause.type : null,
            reason: typeof fireInfo.reason === "string" ? fireInfo.reason : "unknown",
            vision: fireInfo.vision === true || (cause != null && cause.vision === true)
          });
        }
      },
      onDiagnostic: (diag) => handleDiagnostic(diag),
      onSoulTranscript: (entry) => broadcastSoulTranscript(entry),
      // 推論の範囲: ask の時点の会話の窓の始まりと終わりの seq（全経路・SSE "fireAsk"）。
      onAsk: (info) => {
        if (deferredManualAsk) Object.assign(deferredManualAsk, info);
        broadcast("fireAsk", info);
      },
      onTrace: (trace) => {
        const diagnostic = fireAudioDiagnostic(trace);
        if (diagnostic) broadcast("diagnostic", diagnostic);
      },
      // 遅延: 1 返事 1 レコード（SSE "latency"）。
      onLatency: (info) => broadcastReplyLatency(info),
      // S5「目が開く」: キャプチャ成功の「見た」事実（サムネ用 base64 込み）を SSE "visionCaptured" へ。
      // ディスクには一切書かない（notify-and-forget・domain-b.md §4-1 / domain-c.md §）。
      onVisionCaptured: (info) => broadcast("visionCaptured", boundVisionLogEvent(info)),
      // askごとの usage（input_tokens 等・通常 Fire/視覚発火共通）を SSE "usage" へ（domain-b.md §4-2）。
      // 多頭化 Domain C: brain 札を additive で乗せる（broadcastSoulTranscript と同じ brainStatusImpl()
      // 読み取り・in-flight 切替時の近似は同節の注記のとおり）。
      onUsage: (info) => broadcast("usage", { ...info, brain: typeof brainStatusImpl === "function" ? (brainStatusImpl()?.brain ?? null) : null }),
      // 記憶の作り直し Wave 3: 返事の中の思い出しの目印（返事が終わったあとに 1 つずつ）を思い出しの係へ。
      onRecallRequest: (info) => {
        if (!closed && venueLifecycle.phase === "open" && recallDesk && typeof info?.request === "string") {
          recallDesk.request(info.request, info.recallContext);
        }
      },
      onLocalTaskRequest: (info) => {
        const resources = getActiveVenueTaskResources();
        if (!options.localTaskRunner || !resources || killed || typeof info?.request !== "string") return;
        const { request } = info;
        const deliver = (result) => {
          if (getActiveVenueTaskResources() !== resources) return;
          localTaskResults.push({ request, ...result });
          deliverLocalTaskResult();
        };
        // runTask registers the task with the venue synchronously before its first await.
        void options.localTaskRunner({ resources, request }).then(
          (reply) => deliver(typeof reply === "string" ? { reply } : { executionFailed: true }),
          () => deliver({ executionFailed: true })
        );
      },
      // S8「キルスイッチ」born-killed: orchestrator 生成時にサーバの現況キル状態を渡す。killed 変数は
      // 上（:435 付近）で宣言済みゆえここより前に存在する。「キル中に生まれる orchestrator はキル済みで
      // 生まれる」不変の下地（cockpit.mjs の factory は ...hooks を spread するため自動で届く）。
      initialKilled: killed
    });
  }

  // S6「会話が続く」barge-in の結線（additive・薄い）: orchestrator が interrupt を持つときだけ機械弁を
  // 生成する。場の VAD の口（handleVenueVad）が gate.handle を回し、確定で orchestrator.interrupt を呼ぶ。
  // 核心ロジック（機械弁・切断点・interrupt）は純部品/orchestrator 側で fake テスト済み（domain-b.md）。
  if (fireOrchestrator && typeof (/** @type {any} */ (fireOrchestrator).interrupt) === "function") {
    bargeInGate = createBargeInGate({
      // born-disabled（「朗読と合いの手」裁定 1・L0 設計裁定 1）: 起動時の永続 OFF 値をここで直接渡す。
      // 構築後に setEnabled で後追いしない＝起動直後の VAD イベントが割り込み窓を作らない。
      enabled: bargeInInitialEnabled,
      onConfirm: () => {
        try {
          // 中断は best-effort（発話中でなければ no-op・throw は握る）。fire 経路をブロックしない。
          void /** @type {any} */ (fireOrchestrator).interrupt();
        } catch {
          // best-effort（barge-in の失敗で常駐を殺さない）。
        }
      }
    });
  }

  // S6「会話が続く」自発発火スケジューラの結線（additive・薄い）: orchestrator が fire/getState を持つときだけ
  // 生成する。場の VAD の口（handleVenueVad）と正本の購読（openVenueTranscript）が handleVadEvent/handleTranscript を回し、判定に応じて
  // onFireRequest で kind 付き発火要求が来る。
  //  S6 追撃（Domain E・人間ゲート裁定）: call/turn-end を**視覚優先**（fire({vision:"preferred"})）へ格上げ
  //  ——視覚対象が設定済みなら画像付き発火、無/キャプチャ失敗なら画像なしの通常発火へ静かに劣化する（誰も
  //  ボタンを押していない自発発火ゆえ盲目でも嘘にならない・劣化痕跡は fireVisionDegraded 診断のゴースト行）。
  //  silence は従来どおり fire({vision:true})（見えなければ中止＝1 ビットも変えない）。手動 Fire・手動視覚 Fire
  //  は scheduler 非経由ゆえ無関係。busy 無視・空窓等は既存状態機械（fire-orchestrator）に従う。
  //  S7「視聴者が混ざる」: comment / comment-call も call/turn-end と同じ**視覚優先**へ振り分ける（silence 以外
  //  ＝下の三項の else 枝で fire({vision:"preferred"}) になる）。kind は selfFire SSE にそのまま載る（Domain C の
  //  自発発火マーカー材料）。ingestChatMessage（下の取り込み経路）が scheduler.handleChatMessage を回す入口。
  //  「朗読と合いの手」: 第 7 の語彙 interjection（合いの手）も silence ではない＝下の三項の else 枝に
  //  自動的に入り fire({vision:"preferred"}) になる（コード分岐は無改修・scheduler が kind を出すだけ）。
  //  kind:"interjection" も同じ selfFire SSE にそのまま素通しで載る（server/UI 無改修・inventory §3）。
  if (
    fireOrchestrator &&
    typeof (/** @type {any} */ (fireOrchestrator).fire) === "function" &&
    typeof (/** @type {any} */ (fireOrchestrator).getState) === "function"
  ) {
    // fireSchedulerFactory はテスト注入用（既定 createFireScheduler・fireOrchestratorFactory/
    // pipelineFactory と同型の差し替えパターン）。本番（scripts/cockpit.mjs）は指定しない＝常に
    // createFireScheduler が使われ挙動は不変。テストはこれで fake scheduler を注入し、cockpit-server の
    // onFireRequest コールバック（このすぐ下）へ直接 kind を「食わせて」vision 振り分けを検証できる
    // （interjection はタイマー駆動のみで即時発火経路が無いため・server 側ロジックの直接テストに必要）。
    const fireSchedulerFactory =
      typeof options.fireSchedulerFactory === "function" ? options.fireSchedulerFactory : createFireScheduler;
    // 配信の組み直し Domain D: 発火の予定は「配信を始める」のたびに作り直す（積み残しを捨てる・fire-scheduler は reset を
    // 持たない）。自発の ON/OFF・口数は前の値を引き継ぐ（renewFireScheduler）。
    makeFireScheduler = ({ enabled, verbosity }) => fireSchedulerFactory({
      enabled,
      verbosity,
      isBusy: () => standaloneIntuition() || /** @type {any} */ (fireOrchestrator).getState() !== "idle",
      canDeferResponse: standaloneIntuition,
      // Name variants are handling-time providers. They share the current
      // registry identity with Whisper/public state and therefore switch
      // families without recreating the scheduler.
      ...(roleIdentityFn()
        ? {
            nameVariantsProvider: () => {
              const identity = currentRoleIdentity();
              return identity?.voiceCallVariants;
            },
            commentNameVariantsProvider: () => {
              const identity = currentRoleIdentity();
              return identity?.commentCallVariants;
            }
          }
        : {}),
      speakNowMode: speakStartMode === "speak-now",
      onFireRequest: (req) => {
        const kind = req && req.kind;
        requestSelfFire(kind, scheduledFireOptions(kind));
      }
    });
    fireScheduler = makeFireScheduler({ enabled: selfFireInitialEnabled, verbosity: verbosityInitialMode });
    // 配信の組み直し Domain D: 場は閉じた状態で生まれる。場が閉じている間は発火の予定のタイマを張らない（沈黙の予定が
    // 耳の無い間に発火を頼み続けない・棚卸し §5）。畳んだ実体は自発の ON/OFF・口数の置き場として残し、始めるで作り直す。
    parkFireScheduler();

    // speak-now（話し始めの判定・合意 §1〜§3）の部品。fire-scheduler の外に置き、結線だけをここで張る。
    //  - 忙しい: orchestrator が idle でない、またはサーバが呼んだ fire() がまだ片付いていない。
    //  - 判定してよい: speak-now モード・自発 pill ON・KILL でない。
    //  - 応答・自発 → 通常の自発発火と同じ fire({vision:"preferred"})（LLM に区別は伝えない・合意 §2）。
    //  - 画面を見る（look）→ 応答と同じ fire({vision:"preferred"})（追加の指示なし・撮れなかったときの特別扱いもなし・
    //    experiments/04-look-request.md）。cause.choice に "look" が載る。
    //  - 相槌 → 同じ頭・同じセッションで fire({vision:"preferred", instruction})（画面も見る・2026-10-17 改め。その 1 回だけ先頭に
    //    「今は配信者の話に相槌を打つタイミング。」・backchannel.md §2）。発火結果は kind:"speak-now" で
    //    応答・自発と同じ selfFire 行（判定行「判定: 相槌 0.xx」の直後に出る）。前の相槌を喋り始めてから
    //    backchannelMinIntervalMs の間は部品が流す（action=skip-interval・ターミナルの 1 行だけ）。
    //  - 判定行（待つ以外）と失敗は selfFire SSE に相乗りしてフィードへ（合意 §5・新 SSE を足さない）。
    // 配信の組み直し Domain D: speak-now の判定部品も「配信を始める」のたびに作り直す（reset は忙しい間の積み残ししか
    // 捨てず、走っている判定の結果が次の場で返ると発火してしまうため。dispose した古い部品は返ってきた結果を無視する）。
    // Discord モード Domain C: 問いの組は作るときの場の体験の判定の組（judgeSet.speakNow・始める 3 で作り直すのでその場の体験の
    // 問い）。閉じている・配信なら null = 今の配信の問い（相槌の内部指示も問いの組から引く・配信は今の文面）。
    makeSpeakNow = () => {
      const speakNowQuestions = resolveSpeakNowQuestions(venueJudgeSet()?.speakNow ?? null);
      return createSpeakNowController({
        judge: speakNowJudge,
        questions: speakNowQuestions,
        getEntries: () => (venueTranscript ? venueTranscript.all() : []),
        isBusy: () => fireInFlight > 0 || /** @type {any} */ (fireOrchestrator).getState() !== "idle",
        // Discord モード Domain F: 方式は今効いている方式（Discord の場では speak-now に固定）。自発の ON/OFF は Discord では「判定で
        // 話し始めるかどうか」のつまみ（畳んだ発火の予定が値の置き場）。
        isActive: () =>
          effectiveSpeakStartMode() === "speak-now" && fireScheduler != null && effectiveSelfFire() && !killed,
        getName: () => currentSoulName(),
        getVerbosity: effectiveVerbosity,
        nowImpl,
        backchannelMinIntervalMs,
        onFire: (judgment) => {
          const fireOptions = speakNowFireOptions(judgment, speakNowQuestions);
          if (judgment.choice !== "backchannel") {
            requestSelfFire("speak-now", fireOptions);
            return;
          }
          backchannelFirePending = true;
          requestSelfFire("speak-now", fireOptions).finally(() => {
            backchannelFirePending = false;
          });
        },
        onJudgment: (j) => {
          wakeIntuitions();
          if (j.choice !== "wait") {
            // 判定の行: きっかけの seq と行き先（fire / drop-busy / drop-inactive / skip-interval）も載せる（§9）。
            broadcast("selfFire", {
              kind: "speak-now-judgment",
              choice: j.choice,
              probability: j.probability,
              latencyMs: j.latencyMs,
              action: j.action,
              trigger: j.trigger,
              triggerSeq: j.triggerSeq ?? null
            });
          }
          reportSpeakNow({ ok: true, ...j });
        },
        onError: (e) => {
          wakeIntuitions();
          broadcast("selfFire", {
            kind: "speak-now-judgment",
            error: e.message,
            latencyMs: e.latencyMs,
            trigger: e.trigger,
            triggerSeq: e.triggerSeq ?? null
          });
          // Discord モード Domain H: 失敗の種類（持っていれば）も渡す（記録は種類だけを書き、文は書かない）。
          reportSpeakNow({
            ok: false,
            trigger: e.trigger,
            error: e.message,
            latencyMs: e.latencyMs,
            ...(typeof e.errorKind === "string" ? { errorKind: e.errorKind } : {}),
            ...(typeof e.errorStatus === "number" ? { errorStatus: e.errorStatus } : {})
          });
          warnJudgeError("speak-now", e.message);
        }
      });
    };
    speakNow = makeSpeakNow();

    // コメント反応（反応する判定・コメント反応の合意 §1-6〜§2）の部品。speak-now と同じ置き方・同じ「忙しい」と
    // 「判定してよい」（speak-now モード・自発 ON・KILL でない）。従来モードでは呼ばない（今の comment /
    // comment-call のまま）。
    //  - 反応する → 通常の自発発火と同じ fire({vision:"preferred"}) に、どのコメントかを明示する内部指示を
    //    付ける（コメント本文は視聴者の発言として括る・返事は短め）。speak-now の発火とは先に出た方が勝つ
    //    （後から返った方は忙しいので、あとで拾う / 捨てる）。
    //  - 判定行（反応する のときだけ）と失敗は selfFire SSE に相乗りしてフィードへ（新 SSE を足さない）。
    // 配信の組み直し Domain D: コメント反応の判定部品も speak-now と同じく「配信を始める」のたびに作り直す。
    makeCommentReact = () => createCommentReactController({
      judge: commentReactJudge,
      getEntries: () => (venueTranscript ? venueTranscript.all() : []),
      isBusy: () => fireInFlight > 0 || /** @type {any} */ (fireOrchestrator).getState() !== "idle",
      // Discord モード Domain F: コメント反応は Discord では作らない（Discord の場では判定しない・discord-mode.md §8）。
      isActive: () =>
        speakStartMode === "speak-now" && !venueFixesSpeakNow() && fireScheduler != null && fireScheduler.isEnabled() && !killed,
      getName: () => currentSoulName(),
      getVerbosity: () => (fireScheduler ? fireScheduler.getVerbosity() : "normal"),
      getBusyPolicy: () => commentBusyPolicy,
      getHoldLimits: () => ({ maxAgeMs: commentHoldMaxAgeMs, maxCount: commentHoldMaxCount }),
      nowImpl,
      onFire: (judgment) => {
        const fireOptions = commentReactionFireOptions(judgment, currentSoulName());
        return requestSelfFire("comment-react", fireOptions, { commentIds: fireOptions.cause.commentIds.slice() });
      },
      onJudgment: (j) => {
        wakeIntuitions();
        if (j.choice === "react") {
          broadcast("selfFire", {
            kind: "comment-judgment",
            choice: j.choice,
            probability: j.probability,
            latencyMs: j.latencyMs,
            commentId: j.commentId,
            // 行き先（fire / hold-busy / drop-busy / drop-inactive）ときっかけ（comment / after-busy）。
            action: j.action,
            trigger: j.trigger
          });
        }
        reportComment({ stage: "react", ok: true, ...j });
      },
      onError: (e) => {
        wakeIntuitions();
        broadcast("selfFire", { kind: "comment-judgment", error: e.message, latencyMs: e.latencyMs, commentId: e.commentId, trigger: e.trigger });
        reportComment({ stage: "react", ok: false, trigger: e.trigger, commentId: e.commentId, error: e.message, latencyMs: e.latencyMs });
        warnJudgeError("comment-react", e.message);
      },
      onSkip: (s) => reportComment({ stage: "react", ok: true, skipped: true, commentId: s.commentId, action: s.action })
    });
    commentReact = makeCommentReact();
  }

  // 思い出しの係（記憶の作り直し Wave 3 Domain D・recall-flow.md §4・§7）。speak-now / コメント反応とは違い、話し始めの
  // 方式や自発の ON/OFF に関係なく④は動く（①が自分で頼んだことの続き）。KILL 中は発火せず黙って前置きで渡す。
  // 自発の発火が OFF（scheduler の isEnabled が偽・①が自分からしゃべらない設定）のときは、結果をしゃべらせず、
  // 見つかった・見つからなかった・失敗のいずれも次の ask の先頭へ 1 回だけ黙って前置きする（Wave 3 仕上げ・
  // ユーザー決定 2026-10-21。ON/OFF は snapshot の selfFire.enabled と同じ fireScheduler.isEnabled() で見る）。
  if (
    hasRecallRunner() &&
    fireOrchestrator &&
    typeof (/** @type {any} */ (fireOrchestrator).fire) === "function" &&
    typeof (/** @type {any} */ (fireOrchestrator).getState) === "function"
  ) {
    // 配信の組み直し Domain D: 思い出しの係も「配信を始める」のたびに作り直す（recall-desk は reset を持たない）。
    makeRecallDesk = () => {
      const resources = venueTaskResources;
      const ownsVenue = () => !closed && venueLifecycle.phase === "open" && resources != null && resources === venueTaskResources;
      return createRecallDesk({
        // Discord モード Domain B: ④は先頭のロールの束の口で走らせる（そのロールの記憶の置き場を読む）。
        runRecall: (job) => prepareLeadRecall(job)(),
        prepareRecall: prepareLeadRecall,
        onResult: ({ request, reply }) => resources?.noteReply({ kind: "recall", request, reply }),
        // Discord モード Domain C: その場の語の組（④の頼みと①に渡す結果の文面・始める 3 で作り直すのでその場の体験の語）。
        // 閉じている・配信なら null = 今の配信の文面。
        wording: venueExperience ? venueExperience.wording ?? null : null,
        // Discord モード Domain F: その場の「避けるか」の問いの組（judgeSet.recallAvoid・閉じている・配信なら null = 今の配信の問い）。
        recallAvoid: venueJudgeSet()?.recallAvoid ?? null,
        judge: recallJudge,
        getEntries: () => (venueTranscript ? venueTranscript.all() : []),
        isBusy: () => fireInFlight > 0 || /** @type {any} */ (fireOrchestrator).getState() !== "idle",
        isKilled: () => killed,
        isSelfFireOn: effectiveSelfFire,
        getName: () => currentSoulName(),
        nowImpl,
        // 避けない・見つからなかった・④の失敗（見つからなかったと同じ扱い）: 括った指示で①を発火させる（結果は selfFire kind:"recall" でフィードへ）。
        fire: (fireOptions) => ownsVenue() ? requestSelfFire("recall", fireOptions)
          : Promise.resolve({ fired: false, reason: "stream-not-open" }),
        // 避けた・発火できなかった・自発 OFF: 次の ask の先頭に 1 回だけ黙って前置きする。
        defer: (text, recallPhotos, recallContext) => {
          if (!ownsVenue()) return false;
          if (recallContext) return fireOrchestrator?.deferInstruction?.(text, "recall", recallPhotos, recallContext) ?? false;
          if (recallPhotos?.length) return fireOrchestrator?.deferInstruction?.(text, "recall", recallPhotos) ?? false;
          return fireOrchestrator?.deferInstruction?.(text, "recall") ?? false;
        },
        onEvent: (event) => {
          // 画面のログには頼みごとを出してよい（記憶の中身は係が載せない）。ターミナルには頼みごとを渡さない。
          // 新しい SSE は足さず、selfFire に kind:"recall-step" で相乗りする（判定行と同じ流儀）。
          broadcast("selfFire", { kind: "recall-step", ...event });
          if (onRecallEvent) {
            const { request: _request, ...rest } = event;
            try {
              onRecallEvent(rest);
            } catch {
              // ログの失敗で係を止めない。
            }
          }
        },
        onJudgeError: (message) => warnJudgeError("recall", message),
        onRecallError: (message) => {
          warningBoard.pushEvent("recall-error", {
            kind: "recall-error",
            severity: "warn",
            message: "思い出しの失敗",
            detail: typeof message === "string" ? message.slice(0, 200) : null,
            source: "recall"
          });
        }
      });
    };
    recallDesk = makeRecallDesk();
  }

  function deliverLocalTaskResult() {
    if (localResultFirePending || !localTaskResults.length || !getActiveVenueTaskResources() || killed || fireInFlight > 0 ||
        fireOrchestrator?.getState() !== "idle" || venueOutsideVoice() || venueConnectionStatus() === "disconnected") return;
    localResultFirePending = true;
    const previousDelivery = localResultDeliveryCount;
    // A refused Fire or failed ask leaves the result for the next ask.
    void requestSelfFire("local-task-result", { cause: { type: "local-task-result" } }).finally(() => {
      localResultFirePending = false;
      if (localResultDeliveryCount !== previousDelivery) deliverLocalTaskResult();
    });
  }

  /**
   * 自発の発火要求を fire() へ渡し、結果を SSE "selfFire" で結線層外へ通知する（S6 Domain D・
   * 操縦席のタイムラインが自発発火マーカー行/ゴースト行を描く材料・domain-d.md §）。scheduler の
   * onFireRequest と speak-now の発火が共有する。fire() 自体は best-effort（throw は握る・自発発火の
   * 失敗で常駐を殺さない）。結果（fired/reason）が判明してから broadcast する（同期 throw も非同期
   * rejection もどちらも "fired:false" として扱う）。
   * @param {string | undefined} kind
   * @param {{ vision?: boolean | "preferred"; instruction?: string; cause?: object; recallPhotos?: RecallPhotos; recallContext?: RecallContext }} fireOptions  vision:false（と省略）は画面を撮らない通常発火
   *   （思い出しの係）。speak-now は相槌も含めて画面を見る "preferred"（相槌は 2026-10-17 改め）。instruction はその 1 回だけ
   *   先頭に付ける内部指示（相槌・コメント反応・思い出し）。cause はきっかけ（orchestrator が受理・遅延に載せる）。
   * @param {object} [extra]  selfFire SSE に足す付随情報（コメント反応の commentIds = どのコメントで発火したか）。
   * @returns {Promise<any>}  発火の結果を放送し終えたら、その結果で片付く（reject しない・失敗は
   *   `{ fired:false, reason:"error" }`）。思い出しの係が「忙しかったか・受理されたか」を見る。
   */
  function requestSelfFire(kind, fireOptions, extra = {}) {
    // 配信の組み直し 人間ゲート前の直し（Undine）: 場が開いていない間（開きかけ・閉じかけ・閉じている）の自発の発火は捨てる
    // （手動の Fire の refuseManualFireOutsideStream と揃える）。自発の口（発火の予定・speak-now・コメント反応・思い出しの
    // 係）はみなここを通るので、ここ 1 か所で捨てる。頭へ流さず、フィードにも出さない（開きかけの間の取りこぼしは行にしない）。
    // 思い出しの係には受理しなかった結果を返す（busy ではないので届けは「見送り」になる）。
    // Discord モード Domain H（discord-mode.md §13.7）: ここで捨てた要求は今どこにも出ないので、記録の口にだけ渡す
    // （画面・フィードには今までどおり出さない）。
    if (venueLifecycle.phase !== "open") {
      const requestCause = fireOptions && fireOptions.cause && typeof fireOptions.cause === "object" ? /** @type {any} */ (fireOptions.cause) : null;
      reportFireRefused({
        cause: requestCause && typeof requestCause.type === "string" ? requestCause.type : typeof kind === "string" ? kind : null,
        reason: "stream-not-open",
        vision: !!fireOptions && fireOptions.vision === true
      });
      return Promise.resolve({ fired: false, reason: "stream-not-open" });
    }
    // Discord モード Domain I（§13.3）: どの VC にもいない間の自発の発火（遅れて返った判定・思い出しの係など）も捨てる（出口が
    // 無いと声が手元のスピーカーに戻るため）。画面・フィードには出さず、記録の口にだけ 1 回渡す。
    if (venueOutsideVoice()) {
      const requestCause = fireOptions && fireOptions.cause && typeof fireOptions.cause === "object" ? /** @type {any} */ (fireOptions.cause) : null;
      reportFireRefused({
        cause: requestCause && typeof requestCause.type === "string" ? requestCause.type : typeof kind === "string" ? kind : null,
        reason: "not-in-vc",
        vision: !!fireOptions && fireOptions.vision === true
      });
      return Promise.resolve({ fired: false, reason: "not-in-vc" });
    }
    try {
      return trackFire(fireOptions)
        .then((result) => {
          const fireId = result && typeof (/** @type {any} */ (result).fireId) === "number" ? /** @type {any} */ (result).fireId : null;
          broadcast("selfFire", {
            kind,
            fired: !!(result && /** @type {any} */ (result).fired),
            reason: result && /** @type {any} */ (result).reason != null ? /** @type {any} */ (result).reason : null,
            ...extra,
            // 受理した発火の番号（受理・返事・遅延と結ぶ）。受理しなかった発火には付けない。
            ...(fireId != null ? { fireId } : {})
          });
          return result;
        })
        .catch((error) => {
          broadcast("selfFire", { kind, fired: false, reason: "error", message: fireOptions?.recallPhotos?.length ? "日記の写真の取り次ぎに失敗" : errMessage(error), ...extra });
          return { fired: false, reason: "error" };
        });
    } catch (error) {
      broadcast("selfFire", { kind, fired: false, reason: "error", message: fireOptions?.recallPhotos?.length ? "日記の写真の取り次ぎに失敗" : errMessage(error), ...extra });
      return Promise.resolve({ fired: false, reason: "error" });
    }
  }

  function reportVisualIntuition(event) {
    if (closed) return;
    const info = { ...event, venue: intuitionSource?.venue ?? venueExperience?.kind };
    broadcast("visualIntuition", info);
    try { options.onVisualIntuition?.(info); } catch { /* Diagnostic only. */ }
  }

  const visualExperience = fireOrchestrator && options.visualExperienceFactory?.({
    nowImpl, onEvent: reportVisualIntuition,
    getGazeTarget: () => options.screenGaze?.gazeTarget() ?? null,
    onReady: () => visualThinking?.wake(),
    onReset: () => visualThinking?.reset()
  });
  const intuitionBusy = () => fireInFlight > 0 || fireOrchestrator?.getState() !== "idle";
  // 話し終わってから文字が届くまでも待つ。待たずに考え始めると、その言葉を割り込みと取り違える。
  const judging = () => !!pipeline?.userSpeaking?.() || !!pipeline?.transcribing?.() ||
    !!speakNow?.inFlight() || !!speakNow?.pendingWhileBusy() ||
    !!commentReact?.inFlight() || !!commentReact?.heldCount();
  // 直観だけで考えている間に言葉が届いたら譲るか。操縦席の「かぶり」に従う。
  const yieldToSpeech = () => bargeInGate?.isEnabled() === true;
  if (options.voiceIntuition) {
    const { store, connected, onRecord } = options.voiceIntuition;
    voiceVenue = createVoiceIntuitionVenue({
      // 考える機会は画面の直感と同じ場所で作る。それが無ければ記録だけにする。
      store, connected: connected === true && !!visualExperience, nowImpl,
      getLevel: venue => voiceIntuition[venue],
      isCurrent: ears => pipeline === ears, isOpen: voiceThinking,
      holdScreen: () => visualExperience?.hold?.() ?? null,
      onReady: () => visualThinking?.wake(), onReset: () => visualThinking?.reset(),
      onState: setVoiceState,
      onEvent(event) {
        if (!closed) broadcast("voiceIntuition", event);
      },
      onRecord(record) {
        try { onRecord?.(record); } catch { /* Diagnostic only. */ }
      }
    });
    voiceIntuitionStatus.connected = voiceVenue.experience !== null;
  }
  if (visualExperience) {
    visualThinking = createVisualThinking({
      voice: voiceVenue?.experience ?? null, voiceObserving: voiceThinking,
      onVoiceEvent: event => voiceVenue?.report(event),
      experience: visualExperience, nowImpl, onEvent: reportVisualIntuition, fire: trackFire,
      generation: () => venueLifecycle.generation,
      observing: () => intuitionSource !== null && visualIntuition[intuitionSource.venue],
      enabled: effectiveSelfFire,
      available: () => !closed && !killed && venueLifecycle.phase === "open" &&
        !venueOutsideVoice() && venueConnectionStatus() !== "disconnected",
      busy: intuitionBusy, judging, yieldToSpeech
    });
  }

  if (fireOrchestrator && options.getLongTermMemoryPlace) {
    const getPlace = options.getLongTermMemoryPlace;
    longTermVenue = createLongTermVenue({
      connection() {
        if (closed || killed || venueLifecycle.phase !== "open" || !venueTranscript) return null;
        const discord = venueExperience?.kind === "discord";
        const vc = discord ? venueExperience.voiceChannelKey() : null;
        if (discord && (venueConnectionStatus() !== "joined" || !vc)) return null;
        const roleId = currentRoleIdentity()?.id;
        const place = isRoleId(roleId) && typeof leadRole()?.recall?.run === "function" ? getPlace() : null;
        return {
          venue: discord ? "discord" : "stream", lifecycle: venueLifecycle.generation, vc,
          buffer: venueTranscript, roleId, place: place && place.roleId === roleId && place.dir ? place : null
        };
      },
      getSettings: longTermControl.settings,
      createRuntime: options.longTermRuntimeFactory,
      nowImpl, fire: trackFire, canSpeak: effectiveSelfFire,
      busy: intuitionBusy, judging, yieldToSpeech,
      onDiagnostic(event) {
        if (closed) return;
        longTermControl.observe(event);
        broadcast("longTermIntuition", event);
        return options.onLongTermIntuition?.(event);
      }
    });
  }

  // Include the claim-to-thinking interval in busy. Only a free slot may
  // take pending images. A refused concurrent request must leave them intact.
  /** @param {any} requested @returns {Promise<any>} */
  async function trackFire(requested, resumedManual = false) {
    const deferred = visualThinking?.defer(requested) ?? longTermVenue?.thinking()?.defer(requested);
    if (deferred) return deferred;
    const visual = visualThinking?.merge(requested) ?? requested;
    const fireOptions = longTermVenue?.thinking()?.merge(visual) ?? visual;
    const judge = speakNow;
    if (resumedManual) deferredManualAsk = {};
    fireInFlight += 1;
    let result;
    try {
      visualThinking?.started(fireOptions);
      result = await /** @type {any} */ (fireOrchestrator).fire(fireOptions);
      return result;
    } finally {
      fireInFlight -= 1;
      fireOptions.longTerm?.settled(result);
      if (resumedManual) {
        // A resumed manual reply may already have read the speech that
        // arrived during standalone inference. Keep later and unsuccessful
        // turns eligible for after-busy, including SDK and playback interrupts.
        const ask = deferredManualAsk;
        deferredManualAsk = null;
        if (judge === speakNow && ask?.fireId != null && ask.fireId === result?.fireId &&
            Array.isArray(ask.windowSeqs) && !result.interrupted &&
            (result.fired || result.reason === "intentional-silence")) {
          judge?.acknowledgePending(ask.windowSeqs);
        }
      }
      visualThinking?.settled(fireOptions, result);
      if (speakNow) speakNow.notifyIdle();
      if (commentReact) commentReact.notifyIdle();
      if (recallDesk) recallDesk.notifyIdle();
      deliverLocalTaskResult();
      wakeIntuitions();
    }
  }

  // 残量: 変わったら SSE "quota" で流し、残量の警告を決め直す（cockpit-glance-redesign.md §9.2）。
  if (quotaSource && typeof quotaSource.onChange === "function") {
    try {
      quotaUnsub = quotaSource.onChange((q) => {
        if (closed) return;
        broadcast("quota", q ?? null);
        refreshStateWarnings();
      });
    } catch {
      quotaUnsub = null;
    }
  }

  /**
   * 話し始めの方式を切り替える（POST /api/speak-start の実体）。scheduler の turn-end / call /
   * interjection のスイッチを合わせ、speak-now の積み残しを捨てる。
   * @param {"classic" | "speak-now"} mode
   */
  function applySpeakStartMode(mode) {
    speakStartMode = mode;
    if (fireScheduler) fireScheduler.setSpeakNowMode(mode === "speak-now");
    if (speakNow) speakNow.reset();
    if (commentReact) commentReact.reset();
  }

  /**
   * 今のロールの名前（判定の問いと会話のラベル用・snapshot の identity と同じ解決）。配信の組み直し Domain A: 名前は
   * ロールから引く（判定の文面は変えない・値の出どころだけ・設計 §5）。provider が無ければ既定（コーディ）。
   */
  function currentSoulName() {
    const identityFn = roleIdentityFn();
    if (identityFn) return normalizeModelIdentity(identityFn()).canonicalName;
    return DEFAULT_MODEL_IDENTITY.canonicalName;
  }

  /** 判定ごとの記録を呼び出し側（cockpit.mjs のターミナル 1 行）へ渡す（本文は含めない・失敗寛容）。 */
  function reportSpeakNow(/** @type {object} */ info) {
    if (!onSpeakNowJudgment) return;
    try {
      onSpeakNowJudgment(info);
    } catch {
      // ログの失敗で判定を止めない。
    }
  }

  /**
   * 発火の要求を断ったことを呼び出し側（cockpit.mjs の session-usage の fire-refused の行）へ渡す（Discord モード
   * Domain H・本文・id は含めない・失敗寛容 = 記録の失敗で発火の道を止めない）。
   * @param {{ cause: string | null; reason: string; vision: boolean }} info
   */
  function reportFireRefused(info) {
    if (!onFireRefused) return;
    try {
      onFireRefused(info);
    } catch {
      // 記録の失敗で発火の道を止めない。
    }
  }

  /**
   * つまみの切り替え・VC の出来事を呼び出し側（cockpit.mjs の session-usage の control の行）へ渡す（Discord モード
   * Domain H・失敗寛容）。Domain I〜K は VC に入る・抜ける・移る・切れたをここから渡す（例 `{ control: "vc-join" }`・
   * 名前の一覧は session-usage-log.mjs の USAGE_CONTROL_KINDS・VC の名前・Discord の id は渡さない）。
   * @param {{ control: string; from?: boolean | null; to?: boolean | null }} info
   */
  function reportControl(info) {
    if (!onControl) return;
    try {
      onControl(info);
    } catch {
      // 記録の失敗でつまみの操作を止めない。
    }
  }

  /** コメント判定ごとの記録を呼び出し側（cockpit.mjs のターミナル 1 行）へ渡す（本文は含めない・失敗寛容）。 */
  function reportComment(/** @type {object} */ info) {
    if (!onCommentJudgment) return;
    try {
      onCommentJudgment(info);
    } catch {
      // ログの失敗で判定を止めない。
    }
  }

  // ── ライフサイクル ─────────────────────────────────────────────────

  return {
    listen(port = defaultPort) {
      if (options.reservedServer) {
        const address = server.address();
        if (!address || typeof address !== "object" || address.address !== host || address.port !== port) {
          return Promise.reject(new Error("reserved Cockpit address does not match"));
        }
        boundPort = address.port;
        return Promise.resolve(`http://${host}:${boundPort}`);
      }
      return new Promise((resolve, reject) => {
        const onError = (/** @type {Error} */ err) => reject(err);
        server.once("error", onError);
        let rerolls = 0;
        const open = () => {
          server.listen(port, host, () => {
            const address = server.address();
            boundPort = typeof address === "object" && address ? address.port : 0;
            if (port === 0 && FETCH_FORBIDDEN_PORTS.has(boundPort) && rerolls < MAX_PORT_REROLLS) {
              rerolls += 1;
              server.close(() => open());
              return;
            }
            server.removeListener("error", onError);
            resolve(`http://${host}:${boundPort}`);
          });
        };
        open();
      });
    },
    url() {
      return `http://${host}:${boundPort}`;
    },
    isListening: () => server.listening,
    earsStatus: () => earsState,
    /**
     * 場の状態（配信の組み直し Domain D・additive な内部 JS API）。cockpit.mjs が 20 分ごとの保存・Ctrl+C の道で読む。
     * Discord モード Domain B: experience = 開いている場の体験の種類（閉じていれば null・snapshot の stream.experience と同じ）。
     * @returns {{ phase: "closed" | "opening" | "open" | "closing"; error: string | null; openedAtMs: number | null; experience: string | null }}
     */
    streamStatus:() => ({ phase: venueLifecycle.phase, error: venueLifecycle.error, openedAtMs: venueLifecycle.openedAtMs, experience: venueExperienceKind() }),
    streamOcrEnabled,
    directAudioSessionRequired: () => directAudio.sessionRequired(directAudioVenueKind()) || windowAudioSessionRequired(directAudioVenueKind()),
    directAudioSupportChanged() {
      syncVisualSources();
      if (!closed) broadcastState();
    },
    /**
     * 開いている場の言葉（Discord モード Domain C・additive な内部 JS API）。閉じていれば null。wording / teaching が null なら配信の
     * 既定。cockpit.mjs が②の保存を頼んだ時点（語の組）・①のセッションを作る時点と会話指示の編集画面（教えと語の組）で読む。
     */
    venueContext: () => venueContext(),
    discordVenueRole: () => discordVenueOptions?.role ?? null,
    discordVisionTitle,
    venueGeneration: () => venueExperience ? venueLifecycle.generation : null,
    getActiveVenueTaskResources,
    getVenueTaskResourcePath: () => venueTaskResources?.retainedPath() ?? null,
    /** 配信を始める（POST /api/stream/start と同じ関数・テストと内部用）。 */
    startStream: (/** @type {{ device?: string | null; sttEngine?: any; ttsEngine?: any; experience?: any; discordVenue?: any }} */ request = {}) => openStream(request),
    /**
     * Ctrl+C の「配信を終える」（cockpit.mjs の shutdown）。開きかけ・閉じかけなら終わるのを待ち、開いていれば終える
     * （POST /api/stream/stop と同じ closeStream を通る）。閉じていれば何もしない（記憶の保存を頼まない）。
     */
    endStream: () => endStreamForShutdown(),
    /** 発火状態（idle/thinking/speaking）。orchestrator 未注入なら null。 */
    fireState: () => (fireOrchestrator ? fireOrchestrator.getState() : null),
    /**
     * 隙間で手動の圧縮（context-growth-2026-10.md §6）の材料（additive な内部 JS API・HTTP/SSE の契約ではない）。
     * soulIdle = orchestrator が idle で、サーバが呼んだ fire() も片付いている。judging = 話し始め・コメント反応の
     * 判定が進行中か積み残しがある、または弾く判定の待ち行列がある。userSpeaking / lastSpeechEndAtMs = 配信者の
     * VAD（耳が止まっていれば喋っていない扱い）。orchestrator 未注入なら null（圧縮しない）。
     * @returns {{ soulIdle: boolean; judging: boolean; userSpeaking: boolean; lastSpeechEndAtMs: number | null } | null}
     */
    getQuietGap() {
      if (!fireOrchestrator) return null;
      const judging =
        (speakNow != null && (speakNow.inFlight() > 0 || speakNow.pendingWhileBusy() > 0)) ||
        (commentReact != null && (commentReact.inFlight() > 0 || commentReact.heldCount() > 0)) ||
        youtubeComments.hasPending();
      return {
        soulIdle: fireInFlight === 0 && fireOrchestrator.getState() === "idle",
        judging,
        userSpeaking: pipeline != null && typeof pipeline.userSpeaking === "function" && pipeline.userSpeaking(),
        lastSpeechEndAtMs
      };
    },
    /**
     * 声の engine の状態を知らせる口（cockpit.mjs が engine の onStatus を繋ぐ・additive な内部 JS API）。
     * ElevenLabs の reconnecting / down は上の帯の警告になる（AivisSpeech は状態で警告を出さない）。reason に
     * キーや会話の本文を入れない前提（切断などの短い理由・警告の detail）。表示側でも制御文字を除き
     * VOICE_REASON_MAX_CHARS 字で切る。
     * @param {{ engine: string; status: string; reason?: string | null }} info
     */
    setVoiceEngineStatus(info) {
      if (closed || !info || typeof info.engine !== "string") return;
      const status = VOICE_STATUSES.includes(/** @type {any} */ (info.status)) ? /** @type {any} */ (info.status) : "unknown";
      const reason = clipVoiceReason(info.reason);
      if (voice.engine === info.engine && voice.status === status && voice.reason === reason) return;
      voice.engine = info.engine;
      voice.status = status;
      voice.reason = reason;
      broadcastState();
    },
    /**
     * 読みが取れず、口の時間割を簡易版にしたことを知らせる口（ElevenLabs engine の onReadingsFallback から）。
     * 一回きりの警告（60 秒・続けば回数を数える）。detail は出さない（文の本文を警告に載せない）。
     */
    reportVoiceReadingsFallback() {
      if (closed) return;
      warningBoard.pushEvent("tts-readings-fallback", {
        kind: "tts-readings-fallback",
        severity: "warn",
        message: "口の動きを簡易版にした（読みが取れない）",
        source: "elevenlabs"
      });
    },
    /**
     * 頭（Codex）の MCP の名前の読み取り（config/read）に失敗したことを知らせる口（記憶の作り直し Wave 2・
     * ユーザー決定 2026-10-21）。会話は続けるが、ユーザーの MCP サーバーが起動しうるので、上の帯に alert の
     * 一回きりの出来事として出す（60 秒・続けば回数を数える）。detail は出さない（設定の中身を警告に載せない）。
     */
    reportMcpConfigReadFailed() {
      if (closed) return;
      warningBoard.pushEvent("mcp-config-read", {
        kind: "mcp-config-read",
        severity: "alert",
        message: "MCP の一覧を読めなかった（ユーザーの MCP が起動しうる）",
        source: "codex"
      });
    },
    /** 記憶の現況（memoryStatus）が変わったことを知らせる口（記録中の始まり・終わり）。SSE "state" で押す。 */
    memoryStatusChanged() {
      if (closed) return;
      longTermVenue?.sync();
      broadcastState();
    },
    /** 状態とログへ通知する。リセットの失敗は操作した画面が POST の結果から通知する。 */
    broadcastShortTermMemory(event) {
      if (closed) return;
      if (event.phase === "final" && event.kind === "failed") {
        venueLifecycle.warnOnClose("handoff");
      }
      if (event.phase !== "reset" || event.kind !== "failed") broadcast("diagnostic", event);
      broadcastState();
    },
    /**
     * 閉じかけの間の③整理役の始まり・終わりを知らせる口（記憶の整理 Domain C・cockpit.mjs の整理の係が呼ぶ）。snapshot の
     * stream.organising（閉じかけの間だけ載る）を切り替えて SSE "state" で押す。場の段階は closing のまま（始める・ロールの
     * 切り替えは今どおり断る）。サーバは整理の中身を知らない。
     * @param {boolean} organising
     */
    setMemoryOrganising(organising) {
      // 閉じかけの外の true は持たない（次の閉じかけに古い印を持ち越さない）。
      const next = organising === true && venueLifecycle.phase === "closing";
      if (memoryOrganising === next) return;
      memoryOrganising = next;
      if (closed) return;
      broadcastState();
    },
    /** fast の現況（codexFastStatus・モデルが priority を持つかが分かったとき等）が変わったことを知らせる口。SSE "state" で押す。 */
    codexFastStatusChanged() {
      if (closed) return;
      broadcastState();
    },
    /**
     * 圧縮の開始・終了をログのタブへ 1 行（SSE "diagnostic" type:"contextCompaction"）。
     * 数字と種類だけ（本文なし）。kind = "started" | "finished" | "failed"、elapsedMs = 所要時間。started には
     * inputTokens（直近の入力トークン）・thresholdTokens（そのときの目安）・ratio（窓に対する割合の参考）を載せる。
     * あわせて圧縮の最中か（snapshot の compacting・状態のピルの「圧縮中」）を started で true、
     * finished / failed で false にする（変わったら SSE "state"）。
     * @param {{ phase: "started" | "finished" | "failed"; inputTokens?: number | null; thresholdTokens?: number | null; ratio?: number | null; durationMs?: number | null; reason?: string | null; personaInjected?: boolean }} info
     */
    broadcastContextCompaction(info) {
      if (closed) return;
      const phase = info && typeof info.phase === "string" ? info.phase : null;
      if (phase === "started") setContextCompacting(true);
      else if (phase === "finished" || phase === "failed") setContextCompacting(false);
      broadcast("diagnostic", {
        type: "contextCompaction",
        message: null,
        reason: info && typeof info.reason === "string" ? info.reason : null,
        startMs: null,
        endMs: null,
        kind: phase,
        elapsedMs: info && typeof info.durationMs === "number" ? info.durationMs : null,
        charsSpoken: null,
        totalChars: null,
        prefix: null,
        inputTokens: info && typeof info.inputTokens === "number" ? info.inputTokens : null,
        thresholdTokens: info && typeof info.thresholdTokens === "number" ? info.thresholdTokens : null,
        ratio: info && typeof info.ratio === "number" ? info.ratio : null,
        personaInjected: info?.personaInjected === true
      });
    },
    /**
     * 圧縮の最中の表示を戻す（頭のセッションを畳んで作り直すとき・cockpit.mjs）。畳んだセッションの圧縮は
     * もう続かないので、finished / failed が届かなくても「圧縮中」を出しっぱなしにしない。冪等。
     */
    resetContextCompaction() {
      setContextCompacting(false);
    },
    /**
     * 自発発火の ON/OFF を切り替える（S6・Domain D の永続トグルが呼ぶ継ぎ目）。scheduler 未生成
     * （orchestrator 未注入）なら no-op。返り値は反映後の enabled（scheduler 無しは false）。
     * @param {boolean} enabled
     */
    setSelfFireEnabled,
    /** 自発発火の現況（enabled）。scheduler 未生成なら null。 */
    selfFireStatus: () => (fireScheduler ? { enabled: effectiveSelfFire() } : null),
    /** barge-in トグルの現況（enabled）。gate 未生成なら null（selfFireStatus と同型）。 */
    bargeInStatus: () => (bargeInGate ? { enabled: bargeInGate.isEnabled() } : null),
    /**
     * 配信間記憶: 転写の全量スナップショット（cockpit.mjs のチェックポイント/手動記録/shutdown 最終版が
     * ライブ転写を読む口・additive な内部 JS API=HTTP/SSE のワイヤ契約ではない）。場の会話の正本が無い
     * （場が閉じている）なら空配列。all() は防御的コピーを返す
     * （ears/transcript-buffer.mjs）ので呼び出し側が書き換えても正本は壊れない。
     * @returns {Array<any>}
     */
    getTranscript: () => (venueTranscript ? venueTranscript.all() : []),
    // ── S7「視聴者が混ざる」: チャット器官の取り込み経路（Domain C の attach 点）───────────────
    /** チャット器官の 1 コメントを取り込む（append + SSE viewer 行放送 + scheduler.handleChatMessage）。 */
    ingestChatMessage: youtubeComments.ingestChatMessage,
    /** チャット器官の状態遷移を SSE "chatStatus" へ載せる口。 */
    broadcastChatStatus: youtubeComments.broadcastChatStatus,
    /** チャット器官の診断を SSE "chatDiagnostic" へ載せる口。 */
    broadcastChatDiagnostic: youtubeComments.broadcastChatDiagnostic,
    /**
     * 全畳み（冪等）: 全 SSE 応答を end → orchestrator.dispose → pipeline.dispose → http server close。
     * リークするタイマ/ハンドル/子プロセスを残さない。
     */
    async close() {
      if (closed) return;
      closed = true;
      longTermVenue?.close();
      visualThinking?.cancel();
      options.windowCapture?.onChange(null);
      neutral?.close();
      syncDirectAudio();
      syncVisualSources();
      await options.windowCapture?.visionHistory.stop();
      // CLI shutdown uses endStream before server teardown. If HTTP close is already
      // writing, let it finish before tearing down anything it may still use.
      if (venueLifecycle.phase === "closing") await endStreamForShutdown();
      const desk = recallDesk;
      venueTaskResources?.stopAccepting();
      parkRecallDesk(true);
      // S7: 稼働中のチャット器官も畳む（stop()+購読解除・タイマ/プロセスを残さない）。
      youtubeComments.fold();
      if (bargeInGate) {
        try {
          bargeInGate.dispose();
        } catch {
          // best-effort
        }
        bargeInGate = null;
      }
      if (fireScheduler) {
        try {
          fireScheduler.dispose();
        } catch {
          // best-effort
        }
        fireScheduler = null;
      }
      if (speakNow) {
        speakNow.dispose(); // 返事待ちの判定が後から返っても無視する（タイマは judge 側で畳まれる）。
        speakNow = null;
      }
      if (commentReact) {
        commentReact.dispose(); // speakNow と同じ（取っておいたコメントも捨てる）。
        commentReact = null;
      }
      youtubeComments.clearPending();
      warningBoard.dispose(); // 一回きりの警告の消えるタイマを残さない。
      if (quotaUnsub) {
        try {
          quotaUnsub();
        } catch {
          // best-effort
        }
        quotaUnsub = null;
      }
      if (fireOrchestrator) {
        try {
          fireOrchestrator.dispose();
        } catch {
          // best-effort
        }
      }
      sse.close();
      // Discord モード Domain B: 正本を手放す → 耳の束 → 入口（体験）→ 目。
      releaseVenueTranscript();
      const hadEars = await foldVenueEars();
      try {
        await (venueExperience ?? streamExperience).closeEntrance({ hadEars, shutdown: true }, venueControlContext());
      } catch {
        // best-effort（入口を閉じる口が投げても畳む）。
      }
      earsState = "stopped";
      startedAtMs = null;
      try {
        try {
          await drainVenueTasks(desk);
          await releaseVenueTasks();
        } finally {
          await releaseReflectionWorkspace();
        }
      } catch (error) {
        venueLifecycle.setError(errMessage(error));
      }
      venueLifecycle.markClosed();
      stopVenueEyes();
      await new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve(undefined));
      });
    }
  };
}
