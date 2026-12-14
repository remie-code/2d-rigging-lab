// @ts-check
import { scanControlTag, normalizeRecallRequest } from "./recall-tag.mjs";

/** @typedef {{word: string; request: string; position: number}} ConversationRequest */
/** @typedef {{sentences: string[]; requests: ConversationRequest[]}} ReplyDelta */

/**
 * 一括と逐次で同じ読み方を使う。本文には句読点、山括弧、空白などをそのまま残す。
 * @param {unknown} replyText
 */
export function parseConversationReply(replyText) {
  const buffer = createIncrementalSentenceTagBuffer();
  const { sentences, requests } = buffer.flush(typeof replyText === "string" ? replyText : "");
  return { speechText: sentences.join(""), requests };
}

/** 依頼の頭かもしれない部分だけ保留する。確定した本文は文ごとにすぐ渡す。 */
export function createIncrementalSentenceTagBuffer() {
  let plain = "";
  let source = "";
  let sourceStart = 0;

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
      const ch = source[cursor];
      const tag = ch === "<" ? scanControlTag(source, cursor, final) : null;
      if (!tag) {
        plain += ch;
        if (/[。！？!?]/.test(ch)) emitSentence();
        cursor += 1;
        continue;
      }

      const from = cursor + tag.word.length + 1;
      // 語の後ろが届けば、依頼の閉じを待たずに先行する一言を読み上げられる。
      if ((final || source.length > from) && /[\p{L}\p{N}]/u.test(plain)) emitSentence();
      if (tag.kind === "incomplete") break;
      if (tag.kind === "valid") {
        const request = normalizeRecallRequest(source.slice(from, tag.end));
        if (request) out.requests.push({ word: tag.word, request, position: sourceStart + cursor });
        cursor = tag.end + 1;
      } else {
        cursor = tag.end;
      }
    }
    source = source.slice(cursor);
    sourceStart += cursor;
    if (final && plain.length) emitSentence();
    return out;
  };

  return {
    /** @param {string} delta */
    append: (delta) => drain(delta, false),
    // agentMessage の完了時点で確定済みの本文だけを先に出す。
    // source に残った依頼の候補は、次のメッセージとつなげて判定する。
    finishMessage() {
      const sentences = plain ? [plain] : [];
      plain = "";
      return { sentences, requests: [] };
    },
    flush: (tail = "") => drain(tail, true),
    pendingText: () => plain
  };
}
