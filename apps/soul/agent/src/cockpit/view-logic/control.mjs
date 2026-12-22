// @ts-check
/**
 * view-logic: 運転バー（Fire / Fire+視覚 / 自発トグル）の表示導出（preact 非依存の純関数）。
 *
 * 操縦席 UI 改定 Domain C の追加抽出（L0 裁定済みの申し送り・domain-a.md §7-2 / domain-b.md §8-2）。
 * 現 cockpit.html の applySoulState（busy disable + soul-status 文言）・applySelfFire（トグル状態導出）・
 * fire-note 文言体系（Fire ボタン応答の 503/エラー文言 + SSE fire の非受理文言）から DOM 構築 /
 * fetch 配線を剥がして「状態 → 表示構造体 / 文字列」の導出だけを取り出す。機能同値（fixture で固定）。
 *
 * 様式統一（全 view-logic 共通・L0 裁定）: 行テキスト=文字列・状態導出={text, className, …}構造体・
 * **非表示（更新しない）= null**（view-logic が null を返したら呼び出し側は表示を変えない）。
 *
 * 対応（現 cockpit.html）:
 *  - soulStatusView           → :434-441 `applySoulState(state)`（thinking/speaking 以外は idle へ畳む・
 *                                busy 中は Fire / Fire(vision) を disable = 二重の防波堤のUI側）
 *  - fireNoteFromSseFire      → :860-864 SSE fire（accepted:true はノートをクリア=""・
 *                                非受理は "not fired: reason"。Domain B app.mjs:126-128 の暫定移植の統合先）
 *  - fireNoteFromFireResponse → :561-563 / :580-582 POST /api/fire・/api/vision-fire 応答
 *                                （503 = fire 未結線・fired:false は reason・受理は null = ノートを変えない）
 *  - fireRequestErrorNote     → :566-567 / :585-586 fetch catch（"fire error: e" / "vision fire error: e"）
 *  - manualFireStreamView     → 配信の組み直し Domain E: 場が開いていない間は手動の発火を押せない（サーバも 409）。
 *                                Discord モード Domain K: Discord の場で VC にいない間・入っている途中も押せない（注記「VC に入ると押せる」）。
 *                                Discord の場の開きかけ・閉じかけの注記も「VC に入ると押せる」（全体の突き合わせ 2 回目・配信は今のまま）
 *  - selfFireToggleView       → :324-340 `applySelfFire(sf)`（null = scheduler 未生成 → disable +
 *                                "not available"・それ以外は checked/on/off 導出）
 *  - selfFirePostErrorText    → :645-648 POST /api/self-fire 応答（503 / set failed・成功は null）
 *  - selfFireRequestErrorText → :649-650 fetch catch（"self-fire error: e"）
 *  - verbosityPostErrorText    → POST /api/verbosity 応答（503 / invalid mode / set failed・成功は null・
 *                                 selfFirePostErrorText の写経・wave 計画「口数配線」§2 裁定 A）
 *  - verbosityRequestErrorText → POST /api/verbosity の fetch catch（"verbosity error: e"・
 *                                 selfFireRequestErrorText の写経）
 *  - speakStartPostErrorText   → POST /api/speak-start 応答（503 / invalid mode / set failed・成功は null・
 *                                 verbosityPostErrorText の写経・speak-now 合意 §5）
 *  - speakStartRequestErrorText → POST /api/speak-start の fetch catch（"speak-start error: e"）
 *  - commentBusyPostErrorText / commentBusyRequestErrorText → POST /api/comment-busy（忙しい間のコメントの
 *                                 扱い・コメント反応の合意 §2）の応答 / fetch catch（speakStart の写経）
 *  - killSwitchView            → S8「キルスイッチ」: snapshot の `killed` から KILL ボタン / 復帰ボタンの
 *                                 表示構造体を導出（selfFireToggleView の様式踏襲）。通常時は「■ KILL」・
 *                                 キル中は「殺し中」+ 復帰ラベル。
 *  - killPostErrorText         → POST /api/kill 応答のエラー文言（503 / set failed・成功は null・
 *                                 selfFirePostErrorText の写経）
 *  - killRequestErrorText      → POST /api/kill の fetch catch（"kill error: e"・
 *                                 selfFireRequestErrorText の写経）
 *  - bargeInToggleView         → 「朗読と合いの手」: barge-in トグルの状態導出（selfFireToggleView の
 *                                 写経・null = gate 未生成 → disable + "not available"）
 *  - bargeInPostErrorText      → POST /api/barge-in 応答のエラー文言（503 / set failed・成功は null・
 *                                 selfFirePostErrorText の写経）
 *  - bargeInRequestErrorText   → POST /api/barge-in の fetch catch（"barge-in error: e"・
 *                                 selfFireRequestErrorText の写経）
 */

import { discordFireBlockedByVc, isDiscordVenue, DISCORD_FIRE_NOT_IN_VC_NOTE } from "./discord.mjs";

/**
 * soul 状態の表示 + Fire/Fire(vision) の busy disable 導出。
 * thinking / speaking 以外はすべて idle へ畳む（:435）。busy 中（idle 以外）は Fire を disable
 * （busy 中の Fire はサーバ側でも無視される・二重の防波堤 :433 :439-440）。
 * @param {string | null | undefined} state  SSE soul / POST fire 応答の state。
 * @returns {{ text: string; className: string; fireDisabled: boolean }}
 */
export function soulStatusView(state) {
  const st = state === "thinking" || state === "speaking" ? state : "idle";
  return { text: st, className: "soul-state " + st, fireDisabled: st !== "idle" };
}

/**
 * SSE fire イベント → fire-note 文言（:860-864）。
 * accepted:true は ""（ノートをクリア :862）・それ以外は "not fired: reason"（:863）。
 * @param {{ accepted?: boolean; reason?: string | null } | null | undefined} d
 * @returns {string}
 */
export function fireNoteFromSseFire(d) {
  if (d && d.accepted === true) return "";
  return "not fired: " + ((d && d.reason) || "unknown");
}

/**
 * POST /api/fire・/api/vision-fire 応答 → fire-note 文言（:561-563 / :580-582・両ボタン同文言）。
 * 503 = fire 未結線（--channel なしで起動）・fired:false は reason を控えめに表示・
 * 受理（fired:true）は **null = ノートを変えない**（押下時に "" クリア済み :557 :575 の挙動を保存）。
 * @param {{ status: number; j?: { fired?: boolean; reason?: string | null } | null }} res
 * @returns {string | null}
 */
export function fireNoteFromFireResponse(res) {
  if (res.status === 503) return "fire not available (start cockpit with --channel)";
  // 配信の組み直し Domain E: 場が開いていない間の手動の発火はサーバが 409 で断る（理由の文言をそのまま出す）。
  if (res.status === 409) return "not fired: " + ((res.j && /** @type {any} */ (res.j).error) || (res.j && res.j.reason) || "stream-not-open");
  if (res.status === 200 && res.j?.reason === "intentional-silence") return null;
  if (res.j && res.j.fired === false) return "not fired: " + (res.j.reason || "unknown");
  return null;
}

/**
 * 手動の発火（Fire / Fire+視覚）が場の外で押せないか（配信の組み直し Domain E・Undine の追認: 場が閉じている間の手動の
 * 発火は断る）。場が開いていない間（閉じている・開きかけ・閉じかけ）は押せない。stream を持たない古いサーバ（null）は
 * 今までどおり押せる。
 * @param {{ phase?: string } | null | undefined} stream  snapshot の stream。
 * @returns {{ blocked: boolean; note: string }}
 */
export function manualFireStreamView(stream) {
  const phase = stream && typeof stream.phase === "string" ? stream.phase : null;
  const blocked = phase != null && phase !== "open";
  // 全体の突き合わせ（2 回目）・K の持ち越し: Discord の場の開きかけ・閉じかけの間は「VC に入ると押せる」（配信の文言は出さない）。
  // 配信の場・閉じている間（experience が "discord" でない）は今のまま「配信を始めると押せる」。
  if (blocked) return { blocked, note: isDiscordVenue(/** @type {any} */ (stream)) ? DISCORD_FIRE_NOT_IN_VC_NOTE : "配信を始めると押せる" };
  // Discord モード Domain K（設計 §13.3）: Discord の場で VC にいない間・入っている途中は押せない（サーバも not-in-vc で断る）。
  // 配信の場は stream.experience が "discord" でないので今のまま。
  if (discordFireBlockedByVc(/** @type {any} */ (stream))) return { blocked: true, note: DISCORD_FIRE_NOT_IN_VC_NOTE };
  return { blocked, note: "" };
}

/**
 * Fire / Fire(vision) の fetch 失敗 → fire-note 文言（:566-567 / :585-586）。
 * e の文字列化は原実装と同じ文字列連結（"prefix: " + e）。
 * @param {"fire" | "vision"} kind
 * @param {unknown} e
 * @returns {string}
 */
export function fireRequestErrorNote(kind, e) {
  return (kind === "vision" ? "vision fire error: " : "fire error: ") + e;
}

/**
 * 自発トグルの状態導出（applySelfFire :324-340）。
 * sf が null / undefined（scheduler 未生成 = orchestrator 未注入）は「使えない」ことを
 * disable + "not available" で表す（:327-333）。className の末尾スペース（off 時
 * "self-fire-status "）は原実装 :339 `"self-fire-status " + (sf.enabled ? "on" : "")` の踏襲。
 * @param {{ enabled?: boolean } | null | undefined} sf  state snapshot の selfFire。
 * @returns {{ disabled: boolean; checked: boolean; statusText: string; statusClassName: string }}
 */
export function selfFireToggleView(sf) {
  if (!sf) {
    return { disabled: true, checked: false, statusText: "not available", statusClassName: "self-fire-status" };
  }
  const on = !!sf.enabled;
  return {
    disabled: false,
    checked: on,
    statusText: on ? "on" : "off",
    statusClassName: "self-fire-status " + (on ? "on" : "")
  };
}

/**
 * POST /api/self-fire 応答 → エラー文言（:645-648）。成功（200）は **null = エラーなし**
 * （呼び出し側は snapshot 応答を適用する）。
 * @param {{ status: number; ok: boolean; j?: { error?: string | null } | null }} res
 * @returns {string | null}
 */
export function selfFirePostErrorText(res) {
  if (res.status === 503) return "self-fire control not available";
  if (!res.ok) return "set failed: " + ((res.j && res.j.error) || "error");
  return null;
}

/**
 * POST /api/self-fire の fetch 失敗 → エラー文言（:649-650）。
 * @param {unknown} e
 * @returns {string}
 */
export function selfFireRequestErrorText(e) {
  return "self-fire error: " + e;
}

/**
 * POST /api/verbosity 応答 → エラー文言（selfFirePostErrorText の写経・wave 計画「口数配線」§2 裁定 A）。
 * 成功（200）は **null = エラーなし**（呼び出し側は snapshot 応答を適用する）。
 * @param {{ status: number; ok: boolean; j?: { error?: string | null } | null }} res
 * @returns {string | null}
 */
export function verbosityPostErrorText(res) {
  if (res.status === 503) return "verbosity control not available";
  if (!res.ok) return "set failed: " + ((res.j && res.j.error) || "error");
  return null;
}

/**
 * POST /api/verbosity の fetch 失敗 → エラー文言（selfFireRequestErrorText の写経）。
 * @param {unknown} e
 * @returns {string}
 */
export function verbosityRequestErrorText(e) {
  return "verbosity error: " + e;
}

/**
 * POST /api/speak-start 応答 → エラー文言（verbosityPostErrorText の写経・speak-now 合意 §5）。
 * 成功（200）は **null = エラーなし**（呼び出し側は snapshot 応答を適用する）。
 * @param {{ status: number; ok: boolean; j?: { error?: string | null } | null }} res
 * @returns {string | null}
 */
export function speakStartPostErrorText(res) {
  if (res.status === 503) return "speak-start control not available";
  if (!res.ok) return "set failed: " + ((res.j && res.j.error) || "error");
  return null;
}

/**
 * POST /api/speak-start の fetch 失敗 → エラー文言（verbosityRequestErrorText の写経）。
 * @param {unknown} e
 * @returns {string}
 */
export function speakStartRequestErrorText(e) {
  return "speak-start error: " + e;
}

/**
 * POST /api/comment-busy 応答 → エラー文言（成功は null・speakStartPostErrorText の写経・コメント反応の合意 §2）。
 * @param {{ status: number; ok: boolean; j: any }} res
 * @returns {string | null}
 */
export function commentBusyPostErrorText(res) {
  if (res.status === 503) return "comment-busy control not available";
  if (!res.ok) return "set failed: " + ((res.j && res.j.error) || "error");
  return null;
}

/**
 * POST /api/comment-busy の fetch 失敗 → エラー文言（speakStartRequestErrorText の写経）。
 * @param {unknown} e
 * @returns {string}
 */
export function commentBusyRequestErrorText(e) {
  return "comment-busy error: " + e;
}

// ── S8「キルスイッチ」: KILL ボタン / 復帰ボタンの表示導出（selfFireToggleView の様式踏襲）───────

/**
 * KILL スイッチの表示導出（S8）。killed=false（通常時）は「KILL」ボタン（押すと POST /api/kill
 * {killed:true}）。killed=true（キル中）は上の帯を赤くして「KILL 中」+ 一クリック復帰ボタン
 * （押すと POST /api/kill {killed:false}）。操縦席の作り直し（cockpit-glance-redesign.md §4・§7）で
 * 置き場所が運転バーから上の帯へ移り、文言を「KILL」「KILL 中」「復帰」にした。selfFireToggleView と異なり「not available」の disable
 * 概念は持たない（orchestrator 未注入かどうかは snapshot からは分からず、押下時の 503 応答で正直に
 * 表す＝killPostErrorText の責務）。
 * @param {boolean | null | undefined} killed  state snapshot の killed（既定 false 扱い）。
 * @returns {{ killed: boolean; label: string; className: string; statusText: string; statusClassName: string }}
 */
export function killSwitchView(killed) {
  const on = killed === true;
  return {
    killed: on,
    label: on ? "復帰" : "KILL",
    className: "kill-switch" + (on ? " killed" : ""),
    statusText: on ? "KILL 中" : "",
    statusClassName: "kill-status" + (on ? " killed" : "")
  };
}

/**
 * POST /api/kill 応答 → エラー文言（selfFirePostErrorText の写経）。成功（200）は **null = エラーなし**
 * （呼び出し側は snapshot 応答を適用する）。
 * @param {{ status: number; ok: boolean; j?: { error?: string | null } | null }} res
 * @returns {string | null}
 */
export function killPostErrorText(res) {
  if (res.status === 503) return "kill control not available";
  if (!res.ok) return "set failed: " + ((res.j && res.j.error) || "error");
  return null;
}

/**
 * POST /api/kill の fetch 失敗 → エラー文言（selfFireRequestErrorText の写経）。
 * @param {unknown} e
 * @returns {string}
 */
export function killRequestErrorText(e) {
  return "kill error: " + e;
}

// ── 「朗読と合いの手」: barge-in トグルの表示導出（selfFireToggleView の様式踏襲）───────────────

/**
 * barge-in トグルの状態導出（selfFireToggleView の写経）。
 * bi が null / undefined（gate 未生成 = orchestrator.interrupt 未対応）は「使えない」ことを
 * disable + "not available" で表す。className の末尾スペース（off 時 "barge-in-status "）は
 * selfFireToggleView の様式を踏襲。
 * @param {{ enabled?: boolean } | null | undefined} bi  state snapshot の bargeIn。
 * @returns {{ disabled: boolean; checked: boolean; statusText: string; statusClassName: string }}
 */
export function bargeInToggleView(bi) {
  if (!bi) {
    return { disabled: true, checked: false, statusText: "not available", statusClassName: "barge-in-status" };
  }
  const on = !!bi.enabled;
  return {
    disabled: false,
    checked: on,
    statusText: on ? "on" : "off",
    statusClassName: "barge-in-status " + (on ? "on" : "")
  };
}

/**
 * POST /api/barge-in 応答 → エラー文言（selfFirePostErrorText の写経）。成功（200）は **null =
 * エラーなし**（呼び出し側は snapshot 応答を適用する）。
 * @param {{ status: number; ok: boolean; j?: { error?: string | null } | null }} res
 * @returns {string | null}
 */
export function bargeInPostErrorText(res) {
  if (res.status === 503) return "barge-in control not available";
  if (!res.ok) return "set failed: " + ((res.j && res.j.error) || "error");
  return null;
}

/**
 * POST /api/barge-in の fetch 失敗 → エラー文言（selfFireRequestErrorText の写経）。
 * @param {unknown} e
 * @returns {string}
 */
export function bargeInRequestErrorText(e) {
  return "barge-in error: " + e;
}
