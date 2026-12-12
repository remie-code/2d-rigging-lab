// @ts-check
/**
 * view-logic: ヘッダの「一目の健康」の表示導出（preact 非依存の純関数）。
 *
 * 操縦席 UI 改定 Domain B の追加抽出（L0 裁定済みの申し送り・domain-a.md §7-2）。現 cockpit.html の
 * ears 状態表示（applyState 内）と applyHealth（whisper/ffmpeg 死活）から DOM 構築を剥がして
 * 「状態 → 表示構造体」の導出だけを取り出す。機能同値（fixture で固定）。
 *
 * 様式統一（全 view-logic 共通・L0 裁定）: 行テキスト=文字列・状態導出={text, className, …}構造体・
 * **非表示（更新しない）= null**（view-logic が null を返したら呼び出し側は表示を変えない）。
 *
 * 対応（現 cockpit.html）:
 *  - earsStatusView   → :267-270 applyState 内の ears-status 文言 + ears-dot クラス
 *                       （`s.ears === "listening" ? "Listening" : (s.ears === "starting" ? "Starting" : "Stopped")`
 *                        + `"dot " + (earsListening ? "on" : "off")`）
 *  - healthStatusView → :360-366 `applyHealth(id, h)`（`if (!h) return;` = 欠落は表示を更新しない → null）
 *  - mergeHealth      → :271-274 applyState 内 `if (s.health) { applyHealth(...whisper); applyHealth(...ffmpeg); }`
 *                       の「欠落側は前の表示を保持する」状態遷移を preact の state 更新に写した純関数
 *  - voiceOutputLabel → :342-345 `applyAudioDevice(ad)`（ヘッダの「声の出力先」表示に使う文言導出。
 *                        設定引き出し側の結線は Domain C——文言導出だけここで共有する）
 *
 * 多頭化 Domain C（brain-swap-wave-plan.md §3）追加抽出: 設定引き出し「頭脳」区画の表示導出。
 *  - BRAIN_LABELS / brainLabel → 頭 id → 表示ラベル（`BRAINS[*].label` 相当を UI 層で直書き。
 *    cockpit-server.mjs が「頭 id 2 値を直書きする」のと同じ責務境界規律——settings-drawer.mjs は
 *    src/mind/brains.mjs を import しない。「二人目の客が来た時」に選択肢を増やす場所はここ 1 箇所。
 *    2026-07-17 追撃で実際に三人目・四人目（Codex GPT-5.5 / GPT-5.6 Sol）がここへ 2 項目追加された。
 *    2026-10-16 に GPT-5.5 を削除し、GPT-6.1 Sol / Claude Opus 5.5 を追加）。
 *  - brainCredentialHealthLabel → `cockpit.mjs` の `brainStatus()` が返す `credentialHealth`
 *    （資格情報ファイルの**存在確認 boolean のみ**・中身は扱わない・blocking #4）を文言化する。
 *    操縦席は資格情報そのものを扱わない（brain-swap.md §2 UX 裁定）。
 *
 * 操縦席の文字起こし選択（cockpit-stt-selection.md §4.2・§8）追加:
 *  - STT_ENGINE_LABELS / sttStatusView → ヘッダの `stt: ElevenLabs up` / `stt: whisper up` /
 *    `stt: ElevenLabs reconnecting`（黄色）。既存の whisper 死活表示は残したまま足す。
 *  - micInputLabel → 耳が動いている（listening）間だけ出す使用中のマイク名。
 *
 * 声の差し替え Wave 3 Domain E 追加:
 *  - TTS_ENGINE_LABELS / ttsStatusView → ログのタブの健康 1 行の `tts: ElevenLabs up` / `tts: AivisSpeech up` /
 *    `tts: ElevenLabs reconnecting`（黄色）。sttStatusView と同じ形。まだ engine が無い（unknown）間は出さない。
 */

/**
 * ears 状態の表示（ランプ + 文言）。listening は uptime 刻みの条件にも使う（:267）。
 * @param {string | null | undefined} ears  "listening" | "starting" | "stopped" など。
 * @returns {{ listening: boolean; text: string; dotClassName: string }}
 */
export function earsStatusView(ears) {
  const listening = ears === "listening";
  return {
    listening,
    text: listening ? "Listening" : (ears === "starting" ? "Starting" : "Stopped"),
    dotClassName: "dot " + (listening ? "on" : "off")
  };
}

/**
 * whisper/ffmpeg 死活の表示（down は reason を em-dash で併記 + title に生 reason）。
 * h が falsy なら **null = 表示を更新しない**（原実装 `if (!h) return;` の意味論）。
 * @param {{ status?: string; reason?: string | null } | null | undefined} h
 * @returns {{ text: string; className: string; title: string } | null}
 */
export function healthStatusView(h) {
  if (!h) return null;
  return {
    text: h.status + (h.status === "down" && h.reason ? " — " + h.reason : ""),
    className: "hstat " + h.status,
    title: h.reason || ""
  };
}

/**
 * state スナップショットの health を前の health 状態へ合流する（欠落側は前値を保持）。
 * 原実装は applyHealth が `if (!h) return;` で DOM を触らない＝「前の表示のまま」。preact では
 * state の該当キーを保持することが同値。s.health ごと欠落なら全部保持（:271 `if (s.health)`）。
 * @template {{ whisper: any; ffmpeg: any }} T
 * @param {T} prev  現在の health 状態（{ whisper, ffmpeg } 各々 { status, reason } | 初期値）。
 * @param {{ whisper?: any; ffmpeg?: any } | null | undefined} next  state スナップショットの health。
 * @returns {T}
 */
export function mergeHealth(prev, next) {
  if (!next) return prev;
  return /** @type {T} */ ({
    whisper: next.whisper ? next.whisper : prev.whisper,
    ffmpeg: next.ffmpeg ? next.ffmpeg : prev.ffmpeg
  });
}

/**
 * 文字起こしの方式 id → ヘッダ表示名（選択肢の表示は view-logic/settings.mjs の STT_ENGINE_OPTIONS）。
 * @type {Readonly<Record<string, string>>}
 */
export const STT_ENGINE_LABELS = Object.freeze({
  whisper: "whisper",
  elevenlabs: "ElevenLabs",
  // ローカルの文字起こし（子プロセス）。ヘッダは `stt: Zipformer up` / 子が落ちたら `stt: Zipformer down — 理由`。
  parakeet: "Parakeet",
  zipformer: "Zipformer",
  haas: "Haas-ja"
});

/**
 * 健康 1 行に whisper の死活の項目を出すか。文字起こしが whisper のとき（または前回の Start で whisper を選んだとき）
 * だけ出す。ElevenLabs / Parakeet / Zipformer は whisper-server を起動しないので出さない（local-stt-wave-plan 裁定）。
 * state がまだ届かず stt が無い・engine が無いときは、既定の whisper とみなして出す。
 * @param {{ engine?: string | null } | null | undefined} stt
 * @returns {boolean}
 */
export function whisperHealthVisible(stt) {
  return !stt || stt.engine == null || stt.engine === "whisper";
}

/**
 * ヘッダの文字起こし表示（`ElevenLabs up` 等）。state.stt（{ engine, status, reason }）を受ける。
 * down は reason を em-dash で併記（healthStatusView と同じ流儀）。connecting / reconnecting は
 * 黄色のクラス（styles.mjs の .hstat.reconnecting / .hstat.connecting）。stt が無ければ null（出さない）。
 * @param {{ engine?: string | null; status?: string | null; reason?: string | null } | null | undefined} stt
 * @returns {{ text: string; className: string; title: string } | null}
 */
export function sttStatusView(stt) {
  if (!stt) return null;
  const label = (stt.engine && STT_ENGINE_LABELS[stt.engine]) || "unknown";
  const status = stt.status || "unknown";
  return {
    text: label + " " + status + (status === "down" && stt.reason ? " — " + stt.reason : ""),
    className: "hstat " + status,
    title: stt.reason || ""
  };
}

/**
 * 声の方式 id → 表示名（選択肢の表示は view-logic/settings.mjs の TTS_ENGINE_OPTIONS）。
 * @type {Readonly<Record<string, string>>}
 */
export const TTS_ENGINE_LABELS = Object.freeze({
  aivis: "AivisSpeech",
  elevenlabs: "ElevenLabs"
});

/**
 * 健康 1 行の声の表示（`ElevenLabs up` 等）。state.tts（{ engine, status, reason }）を受ける。表示の形は
 * sttStatusView と同じ（down は reason を併記・connecting / reconnecting は黄色）。tts が無い・まだ engine を
 * 用意していない（status unknown）なら null（出さない）。
 * @param {{ engine?: string | null; status?: string | null; reason?: string | null } | null | undefined} tts
 * @returns {{ text: string; className: string; title: string } | null}
 */
export function ttsStatusView(tts) {
  if (!tts || !tts.status || tts.status === "unknown") return null;
  const label = (tts.engine && TTS_ENGINE_LABELS[tts.engine]) || "unknown";
  return {
    text: label + " " + tts.status + (tts.status === "down" && tts.reason ? " — " + tts.reason : ""),
    className: "hstat " + tts.status,
    title: tts.reason || ""
  };
}

/**
 * ヘッダに出す使用中のマイク名（耳が listening の間だけ・それ以外は null = 出さない）。
 * state.device は Start 時の生のデバイス名（未指定 = 既定入力は "default"）。
 * @param {string | null | undefined} ears
 * @param {string | null | undefined} device
 * @returns {string | null}
 */
export function micInputLabel(ears, device) {
  if (ears !== "listening") return null;
  return device ? device : "default";
}

/**
 * 声の出力先の表示文言（未設定は "default"）。原実装 applyAudioDevice の
 * `ad && ad.name ? ad.name : "default"`（:344）と同値。ヘッダの「一目の健康」と
 * 設定引き出し（Domain C）の両方がこの単一導出を使う。
 * @param {{ name?: string | null } | null | undefined} ad
 * @returns {string}
 */
export function voiceOutputLabel(ad) {
  return ad && ad.name ? ad.name : "default";
}

/**
 * 頭 id → 表示ラベル（`src/mind/brains.mjs` の `BRAINS[*].label` 相当を UI 層で直書き・多頭化
 * Domain C）。次の頭を足すときはここへ 1 項目足す（README の provider 追加手引き参照）。
 * @type {Readonly<Record<string, string>>}
 */
export const BRAIN_LABELS = Object.freeze({
  claude: "Claude (Opus 4.8)",
  "claude-opus-55": "Claude (Opus 5.5)",
  codex: "Codex (GPT-5.6 Terra)",
  "codex-56-sol": "Codex (GPT-5.6 Sol)",
  "codex-astra": "GPT-6 Astra",
  "codex-61-sol": "GPT-6.1 Sol",
  "codex-62-astra": "GPT-6.2 Astra",
  "codex-62-sol": "GPT-6.2 Sol",
  "codex-63-astra": "GPT-6.3 Astra"
});

/**
 * 現在の頭の表示ラベル（`{brain}` 形・snapshot.brain / brainStatus() の現況）。未知 id・未指定は
 * "unknown"（cockpit-server 未注入で snapshot.brain が null のとき等）。
 * @param {{ brain?: string | null } | null | undefined} brainStatus
 * @returns {string}
 */
export function brainLabel(brainStatus) {
  const id = brainStatus && brainStatus.brain;
  return (id && BRAIN_LABELS[id]) || "unknown";
}

/**
 * 頭脳の資格情報健康表示（設定引き出し「頭脳」区画・多頭化 Domain C）。`credentialHealth` は
 * cockpit.mjs の `brainStatus()` が返す boolean（資格情報ファイルの**存在確認のみ**・中身は読まない・
 * blocking #4）。健康/未検出/未指定の 3 分岐。
 * @param {{ credentialHealth?: boolean | null } | null | undefined} brainStatus
 * @returns {string}
 */
export function brainCredentialHealthLabel(brainStatus) {
  if (!brainStatus || typeof brainStatus.credentialHealth !== "boolean") return "unknown";
  return brainStatus.credentialHealth ? "ログイン確認済み" : "未検出（codex login してや）";
}
