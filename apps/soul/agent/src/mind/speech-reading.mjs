// @ts-check
import { computeSpokenPrefix } from "./barge-in.mjs";

// 書記素単位で旗、肌色、家族などをまとめて除く。数字・#・* はキーキャップの時だけ除く。
const graphemes = new Intl.Segmenter("ja", { granularity: "grapheme" });
const emoji = /[\p{Emoji}--[\p{P}0-9]]|\p{Emoji}\uFE0F|[0-9#*]\u20E3/v;
// 直前の書記素が別メッセージ・依頼の前に既に確定した場合の、先頭の結合記号や旗のタグ。
const orphan = /^[\u200D\uFE0E\uFE0F\u20E3\u{E0020}-\u{E007F}]/u;

/** 分割受信で修飾子だけが通常の文字に付いた場合も、その文字は残す。 @param {string} segment */
function readSegment(segment) {
  const base = segment.replace(/\p{Emoji_Modifier}/gu, "");
  return orphan.test(base) || emoji.test(base) ? "" : base;
}

/** @param {string} body */
export function speechReading(body) {
  if (!emoji.test(body) && !orphan.test(body)) return body;
  let reading = "";
  for (const { segment } of graphemes.segment(body)) {
    reading += readSegment(segment);
  }
  return reading;
}

/** 一括再生の中断点は読み上げの長さで見積もり、履歴は対応する本文の書記素まで戻す。
 * @param {string} body @param {any[]} timeline @param {number} elapsedMs */
export function transcriptCut(body, timeline, elapsedMs) {
  const speechText = speechReading(body);
  const cut = computeSpokenPrefix({ speechText, timeline, elapsedMs });
  if (body === speechText || !cut.charsSpoken) return cut;
  let consumed = 0;
  let end = 0;
  for (const { segment, index } of graphemes.segment(body)) {
    const reading = readSegment(segment);
    if (!reading) continue;
    consumed += reading.length;
    if (consumed > cut.charsSpoken) break;
    end = index + segment.length;
  }
  return { ...cut, prefix: body.slice(0, end) };
}
