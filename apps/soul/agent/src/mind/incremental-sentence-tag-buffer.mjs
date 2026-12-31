// @ts-check
import { RECALL_WORD, scanControlTag, normalizeRecallRequest } from "./recall-tag.mjs";

// 空白・ゼロ幅文字だけの断片を発話の文にしない。通常の本文と依頼の位置は原文のまま。
const GAP = /[\s\p{Default_Ignorable_Code_Point}]/u;
const SILENCE_MARKER = "<silent>";
// 依頼を取り除いた直後や次のメッセージの先頭で、キーキャップや絵文字表示が確定し得る。
// 通常の句点での送出はそのままに、曖昧な末尾だけは本文の続きか最終 flush まで保留する。
const PENDING_EMOJI = /(?:[0-9#*]\uFE0F?|[‼⁉〰〽])$/u;

/** UTF-16 の位置を維持しつつ、未着の下位サロゲートは次の断片まで待つ。
 * @param {string} input @param {number} at @param {boolean} final */
function readCharacter(input, at, final) {
  const code = input.codePointAt(at);
  if (code == null || (!final && at + 1 === input.length && code >= 0xd800 && code <= 0xdbff)) return "";
  return String.fromCodePoint(code);
}

/** @param {string} text */
export function hasSpeechContent(text) {
  return /[^\s\p{Default_Ignorable_Code_Point}]/u.test(text);
}

/**
 * 目印の候補だけを文字ごとに照合する。異なる語（<smile> や <silent-mode>）と判明した時点で
 * 本文の処理に戻す。未完のまま応答が終われば断片は読まず、沈黙の成功にも数えない。
 * @param {string} input @param {number} start @param {boolean} final
 */
function scanSilence(input, start, final) {
  let matched = 0;
  let slash = false;
  for (let i = start; i < input.length;) {
    const ch = readCharacter(input, i, final);
    if (!ch) break;
    i += ch.length;
    if (GAP.test(ch)) continue;
    const normalized = ch.normalize("NFKC").toLowerCase();
    // XML 風の書き間違い（<silent/>、</silent>）も読まないが、成功扱いにはしない。
    if (normalized === "/" && !slash && (matched === 1 || matched === SILENCE_MARKER.length - 1)) {
      slash = true;
      continue;
    }
    if (normalized !== SILENCE_MARKER[matched]) return null;
    if (++matched === SILENCE_MARKER.length) return { end: i, complete: !slash };
  }
  if (!final) return { end: start, complete: false };
  return { end: input.length, complete: false, matched };
}

/** 前後に本文も依頼もない、応答全体で一つの合図だけが成功。 @param {string} text */
export function isIntentionalSilence(text) {
  const marker = scanSilence(text, 0, true);
  return marker?.complete === true && !hasSpeechContent(text.slice(marker.end));
}

/** @typedef {{word: string; request: string; position: number}} ConversationRequest */
/** @typedef {{sentences: string[]; requests: ConversationRequest[]}} ReplyDelta */

/**
 * 一括と逐次で同じ読み方を使う。本文には句読点、山括弧、空白などをそのまま残す。
 * @param {unknown} replyText
 */
export function parseConversationReply(replyText) {
  const buffer = createIncrementalSentenceTagBuffer();
  const { sentences, requests } = buffer.flush(typeof replyText === "string" ? replyText : "");
  return { speechText: sentences.join(""), requests, recallOnly: buffer.isRecallOnly() };
}

/** 依頼の頭かもしれない部分だけ保留する。確定した本文は文ごとにすぐ渡す。 */
export function createIncrementalSentenceTagBuffer() {
  let plain = "";
  let source = "";
  let sourceStart = 0;
  let hasBody = false;
  let sawSilence = false;
  // 声に出さず取り除いた未完・空の目印も、正常な検索だけの返事とは区別する。
  let sawRecall = false;
  let sawOther = false;

  /** @param {string} delta @param {boolean} final @returns {ReplyDelta} */
  const drain = (delta, final) => {
    if (typeof delta !== "string") throw new TypeError("append(delta): delta must be a string.");
    source += delta;
    /** @type {ReplyDelta} */
    const out = { sentences: [], requests: [] };
    const emitSentence = () => {
      out.sentences.push(plain);
      plain = "";
    };
    let cursor = 0;
    while (cursor < source.length) {
      const ch = readCharacter(source, cursor, final);
      if (!ch) break;
      if (ch === "<" || ch === "＜" || ch === "﹤") {
        const marker = scanSilence(source, cursor, final);
        if (marker) {
          if (marker.end === cursor) break;
          // 末尾の比較「a<s」「1 <」は本文。単独で途切れた記号は発話しない。
          const shortTail = marker.matched != null && marker.matched <= 2;
          if (!shortTail || !hasBody) {
            sawSilence = true;
            cursor = marker.end;
            continue;
          }
        }
      }
      const tag = ch === "<" ? scanControlTag(source, cursor, final) : null;
      if (!tag) {
        plain += ch;
        // 目印しかない返事に付いた句読点を独立した発話にしない。
        // 通常の本文が一度でもあれば、文の区切りも末尾の比較も従来どおり扱う。
        if (!hasBody && !GAP.test(ch)) {
          sawOther = true;
          if (!/\p{P}/u.test(ch)) hasBody = true;
        }
        if (hasBody && /[。！？!?]/.test(ch)) emitSentence();
        cursor += ch.length;
        continue;
      }

      const from = cursor + tag.word.length + 1;
      // 語の後ろが届けば、依頼の閉じを待たずに先行する一言を読み上げられる。
      if ((final || source.length > from) && /[\p{L}\p{N}]/u.test(plain) && !PENDING_EMOJI.test(plain)) emitSentence();
      if (tag.kind === "incomplete") break;
      if (tag.kind === "valid") {
        const request = normalizeRecallRequest(source.slice(from, tag.end));
        const recall = tag.word === RECALL_WORD;
        const valid = recall ? hasSpeechContent(request) : !!request;
        if (valid) out.requests.push({ word: tag.word, request, position: sourceStart + cursor });
        if (recall && valid) sawRecall = true;
        else sawOther = true;
        cursor = tag.end + 1;
      } else {
        sawOther = true;
        cursor = tag.end;
      }
    }
    source = source.slice(cursor);
    sourceStart += cursor;
    if (final && plain.length) {
      if (sawSilence && !hasBody) plain = "";
      else emitSentence();
    }
    return out;
  };

  return {
    /** @param {string} delta */
    append: (delta) => drain(delta, false),
    // agentMessage の完了時点で確定済みの本文だけを先に出す。
    // source に残った依頼の候補は、次のメッセージとつなげて判定する。
    finishMessage() {
      // 空白だけで文を作らず、次の本文に含める。目印の前後の空白もここでは読まない。
      if (!hasBody || !hasSpeechContent(plain) || PENDING_EMOJI.test(plain)) return { sentences: [], requests: [] };
      const sentences = [plain];
      plain = "";
      return { sentences, requests: [] };
    },
    flush: (tail = "") => drain(tail, true),
    isRecallOnly: () => sawRecall && !sawSilence && !sawOther,
    pendingText: () => plain
  };
}
