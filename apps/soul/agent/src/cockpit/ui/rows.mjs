// @ts-check
/**
 * ui: 観測フィードの行レコード構築（preact 非依存の純関数・nowMs 注入）。
 *
 * 現 cockpit.html の Timeline 系ハンドラ（addTranscriptRow/addGhostRow/addFireMarkerRow/
 * addVisionMarkerRow/addBargeInMarkerRow/addSelfFireMarkerRow/
 * showSpeakingRow/removeSpeakingRow/renderHistory・SSE 購読の分岐 :813-897）の移植先。
 * DOM append の代わりに **immutable な feed 状態 { rows, nextId } を返す**。表示文字列・状態導出は
 * すべて view-logic 経由（ここで再実装しない・L0 裁定）。feed.mjs は行レコードを機械的に描くだけ。
 *
 * 行レコード（描画済みフィールドのみ・feed.mjs に表示ロジックを持ち込まない）:
 *  - transcript:       { id, kind:"transcript", timeText, rowClass, whoText, text, latText: string|null }
 *  - speaking:         { id, kind:"speaking" }（文言/クラスは固定・feed.mjs が定型で描く）
 *  - ghost:            { id, kind:"ghost", timeText, text }
 *  - fire-marker:      { id, kind:"fire-marker", timeText, whoText:"fire", markerText:"*", text }
 *  - vision-marker:    { id, kind:"vision-marker", timeText, whoText:"vision", markerText:"*", text, thumbSrc: string|null }
 *  - barge-in-marker:  { id, kind:"barge-in-marker", timeText, whoText:"barge-in", markerText:"!!", text }
 *  - self-fire-marker: { id, kind:"self-fire-marker", timeText, whoText:"self", markerText:"~", text }
 *  - judgment-marker:  { id, kind:"judgment-marker", timeText, whoText:"judge", markerText:"?", text }
 *                      （speak-now の判定行「判定: 自発 0.45」・speak-now 合意 §5）
 *  - recall-marker:    { id, kind:"recall-marker", timeText, whoText:"recall", markerText:"@", text }
 *                      （思い出しの係の行「思い出し中: 「…」」・記憶の作り直し Wave 3）
 *
 * speaking 行の規律（現 cockpit.html と機能同値）:
 *  - 発話の transcript / ghost の追加は speaking 行を**除去してから**積む。ゲーム画面の確定は speaking 行を残す。
 *  - マーカー行（fire/vision/barge-in/self-fire）は除去**しない**（原実装も呼ばない＝
 *    speaking 行がタイムライン途中に残る挙動まで保存）。
 */

import {
  resolveSpeaker,
  speakerLabel,
  speakerRowClass,
  latencyLabel
} from "../view-logic/transcript.mjs";
import {
  fireMarkerText,
  visionMarkerText,
  bargeInMarkerText,
  selfFireMarkerText,
  speakNowJudgmentText,
  commentJudgmentText,
  recallStepText
} from "../view-logic/markers.mjs";
import {
  discardGhostLabel,
  diagnosticGhostLabel,
  selfFireGhostLabel,
  chatDiagnosticGhostLabel,
  speakNowErrorGhostLabel,
  commentJudgmentErrorGhostLabel
} from "../view-logic/ghost.mjs";
import { boundVisionLogEvent, MAX_VISION_LOG_IMAGE_CHARS, MAX_VISION_LOG_IMAGES } from "../view-logic/vision-log.mjs";
import { formatClock } from "../view-logic/format-time.mjs";
import { fireAudioLogText } from "../view-logic/fire-audio-log.mjs";
import { neutralLogView } from "../view-logic/neutral.mjs";
import { visualIntuitionLogView } from "../view-logic/visual-intuition.mjs";
import { voiceIntuitionLogView } from "../view-logic/voice-intuition.mjs";
import { longTermIntuitionLogView } from "../view-logic/long-term-intuition.mjs";

/** @typedef {{ rows: any[]; nextId: number }} FeedState */

/** @param {any} d */
function diagnosticFailure(d) {
  switch (d?.type) {
    case "asrFailure": return "音声認識";
    case "fireEmptyReply":
    case "fireError": return "応答生成";
    case "fireVisionError": return "画面を見て返事";
    case "bargeInStopError": return "再生停止";
    case "bargeInMouthCloseRejected":
    case "bargeInMouthCloseError": return "口の閉鎖";
    case "chatBufferAbsent": return "コメントの統合";
    case "contextCompaction": return d.kind === "failed" ? "会話の圧縮" : "";
    default: return "";
  }
}

/** 空のフィード状態。 */
export function emptyFeed() {
  return { rows: [], nextId: 1 };
}

/** @param {FeedState} feed  @param {any} row */
function appended(feed, row) {
  return { rows: [...feed.rows, { ...row, id: feed.nextId }], nextId: feed.nextId + 1 };
}

/** speaking 行を除去した rows（無ければ同一配列）。 */
function rowsWithoutSpeaking(rows) {
  return rows.some((r) => r.kind === "speaking") ? rows.filter((r) => r.kind !== "speaking") : rows;
}

/**
 * 転写行を積む（addTranscriptRow :386-408 同値・speaking 行は除去してから）。
 * 時刻は d.appendedAtMs 優先（:392 `fmtClock(d.appendedAtMs || Date.now())`）。
 * レイテンシは live 行のみ（latencyLabel が null なら描かない・履歴行は契約上載らない）。
 * **you の行（文字起こし）には遅延を出さない**（whisper / ElevenLabs とも・操縦席の文字起こし選択
 * cockpit-stt-selection.md §4.2。値は SSE には残り、操縦席の標準出力に 1 行ずつ書かれる）。
 * @param {FeedState} feed  @param {any} d  SSE transcript ペイロード。  @param {number} nowMs
 */
export function feedWithTranscript(feed, d, nowMs) {
  const speaker = resolveSpeaker(d);
  const base = speaker === "game" ? feed : { ...feed, rows: rowsWithoutSpeaking(feed.rows) };
  return appended(base, {
    kind: "transcript",
    atMs: d?.appendedAtMs || nowMs, timeText: formatClock(d?.appendedAtMs || nowMs),
    rowClass: speakerRowClass(d),
    whoText: speakerLabel(d),
    text: d && d.text,
    // 多頭化 Domain C: brain 札を additive で latencyLabel へ渡す（d.brain 未搭載の you/viewer 行や
    // brain 未注入時の soul 行は undefined のまま＝従来どおり (Ns) のみ）。
    latText: speaker === "you" || speaker === "game" ? null : latencyLabel(d && d.latencyMs, d && d.brain)
  });
}

/**
 * ゴースト行を積む（addGhostRow :417-429 同値・speaking 行は除去してから）。
 * **label が null なら行を作らない**（意図的非表示リストの機械的遵守・同一 feed を返す）。
 * label は必ず view-logic ghost.mjs の導出値を渡すこと（ここで文字列を組まない）。
 * @param {FeedState} feed  @param {string | null} label  @param {number} nowMs
 */
export function feedWithGhost(feed, label, nowMs, failure = "", status = 0) {
  if (label == null) return feed;
  const base = { ...feed, rows: rowsWithoutSpeaking(feed.rows) };
  const safeCause = Number.isInteger(status) && status >= 400 && status <= 599 ? `HTTP ${status}` : "原因の情報なし";
  return appended(base, { kind: "ghost", ...(failure && { failure, safeCause }), atMs: nowMs, timeText: formatClock(nowMs), text: label });
}

/**
 * 発火マーカー行を積む（addFireMarkerRow :448-461 同値・時刻は d.atMs 優先 :452）。
 * @param {FeedState} feed  @param {any} d  SSE fire ペイロード（accepted:true）。  @param {number} nowMs
 */
export function feedWithFireMarker(feed, d, nowMs) {
  return appended(feed, {
    kind: "fire-marker",
    fireId: d?.fireId ?? null,
    atMs: d?.atMs || nowMs, timeText: formatClock(d?.atMs || nowMs),
    whoText: "fire",
    markerText: "*",
    text: fireMarkerText(d)
  });
}

/** @param {FeedState} feed @param {any} d @param {number} nowMs */
function feedWithFireAudio(feed, d, nowMs) {
  const text = fireAudioLogText(d);
  if (!text || !Number.isSafeInteger(d.fireId) || d.fireId <= 0) return feed;
  const index = feed.rows.findLastIndex((row) =>
    (row.kind === "fire-marker" || row.kind === "ghost") && row.fireId === d.fireId);
  const failure = ["preparation-failed", "inference-failed", "capture-failed", "acknowledge-failed", "target-missing"].includes(d.status)
    ? { failure: d.source === "window" ? "窓の音" : "音声入力", safeCause: text }
    : {};
  if (index === -1) {
    return appended(feed, { kind: "ghost", ...failure, fireId: d.fireId, atMs: nowMs, timeText: formatClock(nowMs), text: `発話 #${d.fireId} — ${text}` });
  }
  const rows = [...feed.rows];
  rows[index] = { ...rows[index], ...failure, text: `${rows[index].text} · ${text}` };
  return { ...feed, rows };
}

/**
 * 「見た」マーカー行を積む（addVisionMarkerRow :487-507 同値）。
 * サムネは data URI を組んで <img> にだけ渡す（どこにも保存しない・:498-504）。
 * @param {FeedState} feed  @param {any} d  SSE visionCaptured ペイロード。  @param {number} nowMs
 */
export function feedWithVisionMarker(feed, d, nowMs) {
  const event = boundVisionLogEvent(d ?? {});
  const src = (jpeg) => jpeg ? "data:image/jpeg;base64," + jpeg : null;
  const frames = event.frames?.map((frame) => ({
    src: src(frame.jpegBase64),
    label: frame.offsetMs === 0 ? "現在" : `${frame.offsetMs} ms`
  }));
  const next = appended(feed, {
    kind: "vision-marker",
    atMs: nowMs, timeText: formatClock(nowMs),
    whoText: "vision",
    markerText: "*",
    text: visionMarkerText(d),
    fireId: event.fireId ?? null,
    thumbSrc: src(event.jpegBase64),
    frames,
    imagesUnavailable: event.imagesUnavailable === true
  });

  // Discard oldest groups atomically, keeping their text and relative times.
  let count = 0;
  let chars = 0;
  const dataUrlPrefixLength = "data:image/jpeg;base64,".length;
  for (let index = next.rows.length - 1; index >= 0; index--) {
    const row = next.rows[index];
    if (row.kind !== "vision-marker" || row.imagesUnavailable) continue;
    const sources = (row.frames?.map((frame) => frame.src) ?? [row.thumbSrc]).filter(Boolean);
    count += sources.length;
    chars += sources.reduce((total, source) => total + source.length - dataUrlPrefixLength, 0);
    if (sources.length && (count > MAX_VISION_LOG_IMAGES || chars > MAX_VISION_LOG_IMAGE_CHARS)) {
      next.rows[index] = {
        ...row,
        thumbSrc: null,
        frames: row.frames?.map((frame) => ({ ...frame, src: null })),
        imagesUnavailable: true
      };
    }
  }
  return next;
}

/**
 * barge-in 中断マーカー行を積む（addBargeInMarkerRow :512-525 同値）。
 * @param {FeedState} feed  @param {any} d  diagnostic type=="bargeIn" ペイロード。  @param {number} nowMs
 */
export function feedWithBargeInMarker(feed, d, nowMs) {
  return appended(feed, {
    kind: "barge-in-marker",
    atMs: nowMs, timeText: formatClock(nowMs),
    whoText: "barge-in",
    markerText: "!!",
    text: bargeInMarkerText(d)
  });
}

/**
 * 自発発火マーカー行を積む（addSelfFireMarkerRow :531-543 同値・fired:true のみ）。
 * @param {FeedState} feed  @param {any} d  SSE selfFire ペイロード（fired:true）。  @param {number} nowMs
 */
export function feedWithSelfFireMarker(feed, d, nowMs) {
  return appended(feed, {
    kind: "self-fire-marker",
    atMs: nowMs, timeText: formatClock(nowMs),
    whoText: "self",
    markerText: "~",
    text: selfFireMarkerText(d)
  });
}

/**
 * speak-now の判定行を積む（speak-now 合意 §5・SSE selfFire kind:"speak-now-judgment" の成功分）。
 * マーカー行の一種（speaking 行は除去しない＝自発マーカーと同じ規律）。
 * コメント反応の判定行（「コメント判定: 反応 0.92」）も同じ行種で描く（text を渡す）。
 * @param {FeedState} feed  @param {any} d  SSE selfFire（kind:"speak-now-judgment"・choice/probability）。  @param {number} nowMs
 * @param {string} [text]  行の文字列（省略時は speak-now の判定行）。
 */
export function feedWithJudgmentMarker(feed, d, nowMs, text) {
  return appended(feed, {
    kind: "judgment-marker",
    atMs: nowMs, timeText: formatClock(nowMs),
    whoText: "judge",
    markerText: "?",
    text: text ?? speakNowJudgmentText(d)
  });
}

/**
 * 思い出しの係の行を積む（記憶の作り直し Wave 3・SSE selfFire kind:"recall-step"）。マーカー行の一種
 * （speaking 行は除去しない）。
 * @param {FeedState} feed  @param {any} d  SSE selfFire（kind:"recall-step"・phase/request）。  @param {number} nowMs
 */
export function feedWithRecallMarker(feed, d, nowMs) {
  return appended(feed, {
    kind: "recall-marker", safeCause: "原因の情報なし", failure: d?.judgeFailed ? "記憶の判定" : d?.failed ? "記憶の検索" : "",
    atMs: d?.atMs || nowMs, timeText: formatClock(d?.atMs || nowMs),
    whoText: "recall",
    markerText: "@",
    text: recallStepText(d)
  });
}

/**
 * speaking 行の出現/消滅（showSpeakingRow :374-384 / removeSpeakingRow :370-373 同値）。
 * visible=true: 既にあれば同一 feed（:375 `if (speakingRow) return;`）・なければ末尾に追加。
 * visible=false: あれば除去・なければ同一 feed。
 * @param {FeedState} feed  @param {boolean} visible
 */
export function feedWithSpeaking(feed, visible) {
  const has = feed.rows.some((r) => r.kind === "speaking");
  if (visible) {
    return has ? feed : appended(feed, { kind: "speaking" });
  }
  return has ? { ...feed, rows: feed.rows.filter((r) => r.kind !== "speaking") } : feed;
}

/**
 * タブ開き直しの履歴復元（renderHistory :410-413 同値・全置換）。
 * GET /api/state の transcripts[] を新規フィードへ積む（履歴エントリに latencyMs は契約上
 * 載らない = latText は自然に null・live 行のみ (Ns) が付く・domain-a.md §3.3 注）。
 * @param {any[]} transcripts  @param {number} nowMs
 * @returns {FeedState}
 */
export function feedFromHistory(transcripts, nowMs) {
  let feed = emptyFeed();
  for (const entry of transcripts || []) feed = feedWithTranscript(feed, entry, nowMs);
  return feed;
}

/**
 * SSE イベント → フィード状態遷移の単一経路（現 cockpit.html subscribe :814-897 の
 * タイムライン系分岐の移植先）。**タイムラインに行を作らないイベント
 * （state/soul/usage/chatStatus・vad の未知 type・fire の accepted!=true）は同一 feed を返す**。
 * 非タイムライン効果（discarded カウンタ・fire-note・usage 表示・chat 状態・snapshot 適用）は
 * app.mjs のハンドラが担う（§ SSE 対応表は waves/cockpit-redesign/domain-b.md §3）。
 *
 * 分岐の根拠:
 *  - vad（:817-821）: speechStart → speaking 出現 / speechEnd・speechCancel → 消滅。
 *  - transcript（:822）: 転写行。
 *  - discard（:825-829）: ゴースト行 "(discarded)"・reason "cough" は "(咳として落とした)"（カウンタ更新と上の帯の札は app.mjs）。
 *  - diagnostic（:830-855）: **type=="bargeIn" を先に専用マーカー行へ分流**（L0 裁定・:842）。
 *    それ以外は diagnosticGhostLabel 経由（null = 意図的非表示 = 行を作らない）。
 *  - fire（:860-864）: accepted:true のみマーカー行（fire-note は app.mjs）。
 *  - visionCaptured（:866）: 視覚マーカー行。
 *  - selfFire（:874-878）: fired:true はマーカー行 / fired:false はゴースト行。
 *    kind:"speak-now-judgment"（speak-now の判定・相乗り）は先に分流: error ありはゴースト行
 *    「(判定エラー: …)」・それ以外は判定行「判定: 自発 0.45」。
 *    kind:"comment-judgment"（コメント反応の判定・相乗り）も同様: error ありは「(コメント判定エラー: …)」・
 *    それ以外は判定行「コメント判定: 反応 0.92」。発火結果（kind:"comment-react"）は従来の自発マーカー。
 *    kind:"recall-step"（思い出しの係の出来事・相乗り）は思い出しの行「思い出し中: 「…」」。思い出した結果を
 *    言わせた発火（kind:"recall"）は従来の自発マーカー。
 *  - chatDiagnostic（:888-897）: chatDiagnosticGhostLabel 経由（観測補助 4 種は null = 非表示）。
 *    kind:"commentRejected"（弾いたコメント）は「(弾いた: 乗っ取り)」。
 *
 * @param {FeedState} feed  @param {string} eventName  @param {any} d  @param {number} nowMs
 * @returns {FeedState}
 */
export function feedAfterSseEvent(feed, eventName, d, nowMs) {
  switch (eventName) {
    case "vad": {
      const type = d && d.type;
      if (type === "speechStart") return feedWithSpeaking(feed, true);
      if (type === "speechEnd" || type === "speechCancel") return feedWithSpeaking(feed, false);
      return feed;
    }
    case "transcript":
      return feedWithTranscript(feed, d, nowMs);
    case "discard":
      return feedWithGhost(feed, discardGhostLabel(d), nowMs);
    case "diagnostic":
      if (d?.type === "shortTermMemory") {
        const action = d.kind === "restored" ? "復元" : d.kind === "reset" ? "リセット" :
          d.kind === "saved" ? (d.phase === "checkpoint" ? "途中保存" : "最終保存") : null;
        return action ? feedWithGhost(feed, `(短期記憶: ${action})`, nowMs) : feed;
      }
      if (d?.type === "neutral") {
        const entry = neutralLogView(d);
        return entry ? appended(feed, { kind: "neutral-marker", atMs: nowMs, timeText: formatClock(nowMs), ...entry }) : feed;
      }
      if (d && d.type === "bargeIn") return feedWithBargeInMarker(feed, d, nowMs);
      if (d?.type === "fireAudioInput" || d?.type === "fireAudioOutcome") return feedWithFireAudio(feed, d, nowMs);
      return feedWithGhost(feed, diagnosticGhostLabel(d), nowMs, diagnosticFailure(d), d?.status);
    case "fire":
      return d && d.accepted === true ? feedWithFireMarker(feed, d, nowMs) : feed;
    case "visionCaptured":
      return feedWithVisionMarker(feed, d, nowMs);
    case "longTermIntuition":
    case "voiceIntuition":
    case "visualIntuition": {
      const entry = eventName === "longTermIntuition" ? longTermIntuitionLogView(d)
        : eventName === "voiceIntuition" ? voiceIntuitionLogView(d) : visualIntuitionLogView(d);
      if (!entry) return feed;
      // 観測側で障害ごとに一度だけ通知する。回復後も同じ文言になるため、全件を記録する。
      const atMs = Number.isFinite(d.atMs) && Math.abs(d.atMs) <= 8.64e15 ? d.atMs : nowMs;
      return appended(feed, { kind: "intuition-marker", atMs, timeText: formatClock(atMs), ...entry });
    }
    case "selfFire":
      if (d && d.kind === "speak-now-judgment") {
        return d.error != null
          ? feedWithGhost(feed, speakNowErrorGhostLabel(d), nowMs, "発話判定")
          : feedWithJudgmentMarker(feed, d, nowMs);
      }
      if (d && d.kind === "recall-step") return feedWithRecallMarker(feed, d, nowMs);
      if (d && d.kind === "comment-judgment") {
        // コメント反応の判定（反応する のときだけサーバが流す）/ 判定エラー（コメント反応の合意 §3）。
        return d.error != null
          ? feedWithGhost(feed, commentJudgmentErrorGhostLabel(d), nowMs, "コメント判定")
          : feedWithJudgmentMarker(feed, d, nowMs, commentJudgmentText(d));
      }
      return d && d.fired
        ? feedWithSelfFireMarker(feed, d, nowMs)
        : feedWithGhost(feed, selfFireGhostLabel(d), nowMs);
    case "chatDiagnostic":
      return feedWithGhost(feed, chatDiagnosticGhostLabel(d), nowMs, d?.kind === "commentRejected" ? (d.reject === "error" ? "コメント判定" : "") : "チャット取得");
    default:
      // state / soul / usage / chatStatus はタイムライン行を作らない（app.mjs が別状態へ反映）。
      return feed;
  }
}
