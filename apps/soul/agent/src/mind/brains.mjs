// @ts-check
/**
 * 知性契約 typedef + 頭の表（フラット registry）— apps/soul/agent（多頭化 Domain A）。
 *
 * 「頭が替わっても魂は不変」の唯一の数値/宣言の在り処。expression-table.mjs（S4 Domain A）と
 * 同じ意匠——**唯一の宣言テーブルを `Object.freeze` で持ち、消費側（Domain B の配線）はここを
 * import するだけ**。頭を増やすときはこのオブジェクトへ 1 項目足すだけでよい形にする。
 *
 * ── 知性契約（現外形の凍結）──────────────────────────────────────────────
 *  頭セッションの外形は llm-session.mjs（Claude 頭）の戻り値そのまま。ttftMs は Codex 頭では常に
 *  null になるが、fire-orchestrator の消費面は replyText/usage のみ（ttftMs/elapsedMs は grep で
 *  参照ゼロ・brain-swap-inventory.md §2-1）なので **null 安全**——契約はこの現外形をそのまま
 *  凍結すればよく、Codex 頭が来ても壊れる箇所は無い。
 *
 * @typedef {object} MindSessionAskResult
 * @property {string} replyText  応答全文（読み上げ・会話ログの正本）。
 * @property {any} usage  頭ごとの usage 形（Claude: {input_tokens,output_tokens,...} / Codex も同名フィールドを持つ）。
 * @property {number | null} ttftMs  最初のトークン到達までの ms（観測不能な頭は null）。
 * @property {number} elapsedMs  ask 開始から応答確定までの実測 ms。
 *
 * @typedef {object} MindSession
 * @property {(content: string | Array<any>) => Promise<MindSessionAskResult>} ask
 *   非空文字列、または非空の content ブロック配列（S5 視覚発火の型）を受理する。
 * @property {() => Promise<void>} dispose  頭を畳む（常駐プロセスの終了 / rollout 掃除 等は頭ごとの私事）。
 *
 * ── 頭の表のエントリ形 ─────────────────────────────────────────────────
 * @typedef {object} BrainEntry
 * @property {string} id  registry のキーと同じ一意識別子。
 * @property {string} label  操縦席の表示札（設定層「頭脳」区画の select 表記）。
 * @property {(options?: object) => MindSession} create  頭セッションを起動する（Domain B が options に
 *   systemPrompt 等を渡す）。**ここでは呼ばない**（health test は実 create を呼ばない＝実 SDK 消費ゼロ）。
 * @property {string} credentialPath  資格情報ファイルの絶対パス（健康表示の存在確認用・中身は読まない）。
 *
 * 配信の組み直し Domain A: 頭は名前（identity）を持たない。名前はロール（src/roles/role-store.mjs）が持ち、
 * ロールは「どの頭で動かすか」をこの表の id で指すだけ。頭の性質（資格情報・Claude の env ガード・Codex の残量・
 * fast・文脈の圧縮）は頭に付いたまま。
 */

import os from "node:os";
import path from "node:path";
import { createLlmSession } from "./llm-session.mjs";
import { createCodexSession, DIRECT_AUDIO_CODEX_MODEL } from "./codex-session.mjs";

const DIRECT_AUDIO_BRAIN_ID = "codex-63-astra";

/** 判定には場で実際に選ばれた頭の ID を渡す。 @param {unknown} brainId */
export function supportsDirectAudioForBrain(brainId) {
  return brainId === DIRECT_AUDIO_BRAIN_ID;
}

/**
 * 頭の表（フラット registry・v0 裁定=brain-swap.md §2・2026-07-17 追撃で claude/codex の 2 項目から
 * Codex 側 2 頭を追加して 4 項目へ・以後 Astra 追加、2026-10-16 に GPT-5.5 削除と GPT-6.1 Sol / Claude Opus 5.5
 * 追加で 6 項目）。**この Object.freeze が唯一の宣言の在り処**
 * （expression-table.mjs 式）。llm-session.mjs（Claude 頭）は無変更のまま。
 *
 * @type {Readonly<Record<string, Readonly<BrainEntry>>>}
 */
export const BRAINS = Object.freeze({
  claude: Object.freeze({
    id: "claude",
    label: "Claude (Opus 4.8)",
    create: (options) => createLlmSession(options),
    credentialPath: path.join(os.homedir(), ".claude", ".credentials.json")
  }),
  // ── 2026-10-16 追加: Claude 側の別モデル（Opus 5.5）──────────────────────────────────────────
  //  既存 claude 行（Opus 4.8・llm-session.mjs の DEFAULT_MODEL）は残し、model だけを options 経由で
  //  上書きする別行として足す（llm-session.mjs 本体は無変更・codex 側の別モデル行と同じ流儀）。
  //  資格情報・Anthropic env ガードは claude 行と共有する。
  "claude-opus-55": Object.freeze({
    id: "claude-opus-55",
    label: "Claude (Opus 5.5)",
    create: (options) => createLlmSession({ ...options, model: "claude-opus-5-5" }),
    credentialPath: path.join(os.homedir(), ".claude", ".credentials.json")
  }),
  codex: Object.freeze({
    id: "codex",
    label: "Codex (GPT-5.6 Terra)",
    create: (options) => createCodexSession(options),
    credentialPath: path.join(os.homedir(), ".codex", "auth.json")
  }),
  // ── 追撃(2026-07-17・S8後の人間ゲート観測「Terra は自然だが深みがない」を受けた比較追加)────────
  //  registry はフラットな行追加で増設を受ける設計(brain-swap.md §2 裁定)どおり、Codex 側の別モデルを
  //  行追加するだけ。codex-session.mjs 本体は無変更(model/effort は createCodexSession の options 経由で
  //  受ける既存設計のまま)。誤 ID なら startThread の初回 run が 400 で即可視(Terra 導入時の実測どおりの
  //  安全な失敗形・brain-swap-terra.md)。
  //  2026-10-16: GPT-5.5 行（"codex-55"）は Codex から外れた（10/14・bundled 0.153.4 の model/list にも
  //  不在）ため削除。保存済みの値に "codex-55" が残っていても BRAIN_IDS の検証で既定へ倒れる（配信の組み直し
  //  Domain A からは role.json の brain を role-store.mjs の normalizeRole が検証する）。
  "codex-56-sol": Object.freeze({
    id: "codex-56-sol",
    label: "Codex (GPT-5.6 Sol)",
    // App Server 0.144.5 の model/list 実測で Sol は low..ultra を列挙し none を列挙しなかった。
    // progressive speech の accepted decision に従い、Sol は effort=low へ共通 adapter 経由で配線する。
    create: (options) => createCodexSession({ ...options, model: "gpt-5.6-sol", effort: "low" }),
    credentialPath: path.join(os.homedir(), ".codex", "auth.json")
  }),
  "codex-astra": Object.freeze({
    id: "codex-astra",
    label: "GPT-6 Astra",
    create: (options) => createCodexSession({ ...options, model: "gpt-6-astra", effort: "low" }),
    credentialPath: path.join(os.homedir(), ".codex", "auth.json")
  }),
  "codex-61-sol": Object.freeze({
    id: "codex-61-sol",
    label: "GPT-6.1 Sol",
    // 2026-10-16 追加。@openai/codex-sdk 0.163.0 同梱 App Server の model/list 実測で gpt-6.1-sol は
    // supportedReasoningEfforts = low..ultra（none なし・default low）。Sol/Astra と同じく最小の low。
    create: (options) => createCodexSession({ ...options, model: "gpt-6.1-sol", effort: "low" }),
    credentialPath: path.join(os.homedir(), ".codex", "auth.json")
  }),
  "codex-62-astra": Object.freeze({
    id: "codex-62-astra",
    label: "GPT-6.2 Astra",
    create: (options) => createCodexSession({ ...options, model: "gpt-6.2-astra", effort: "low" }),
    credentialPath: path.join(os.homedir(), ".codex", "auth.json")
  }),
  "codex-62-sol": Object.freeze({
    id: "codex-62-sol",
    label: "GPT-6.2 Sol",
    create: (options) => createCodexSession({ ...options, model: "gpt-6.2-sol", effort: "low" }),
    credentialPath: path.join(os.homedir(), ".codex", "auth.json")
  }),
  [DIRECT_AUDIO_BRAIN_ID]: Object.freeze({
    id: DIRECT_AUDIO_BRAIN_ID,
    label: "GPT-6.3 Astra",
    create: (options) => createCodexSession({ ...options, model: DIRECT_AUDIO_CODEX_MODEL, effort: "low" }),
    credentialPath: path.join(os.homedir(), ".codex", "auth.json")
  })
});

/**
 * 頭の識別子リスト（登録順）。Domain B の select 描画・妥当性検証の単一の正。
 * @type {ReadonlyArray<string>}
 */
export const BRAIN_IDS = Object.freeze(Object.keys(BRAINS));

/** @param {unknown} brainId */
export function isCodexBrainId(brainId) {
  return typeof brainId === "string" && (brainId === "codex" || brainId.startsWith("codex-"));
}
