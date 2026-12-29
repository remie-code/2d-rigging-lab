// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { createIncrementalSentenceTagBuffer, parseConversationReply } from "./incremental-sentence-tag-buffer.mjs";

function stream(chunks) {
  const buffer = createIncrementalSentenceTagBuffer();
  const results = chunks.map((chunk) => buffer.append(chunk));
  results.push(buffer.flush());
  assert.deepEqual(buffer.flush(), { sentences: [], requests: [] });
  return { sentences: results.flatMap((o) => o.sentences), requests: results.flatMap((o) => o.requests) };
}

test("普通の本文、比較、旧語、未知語、壊れた山括弧に制御や補正を加えない", () => {
  for (const text of [
    "日本語。これは 3 > 2、a<b！", "<smile><troubled><surprised><nod><look-away><look-camera>",
    "<intent 何かしたい>一文目。二文目。<intent>", "< intent>< సintent なにか><i\u200bntent>",
    "<s\u200bmile><\ufeffnod><unknown arg><未知語>。", "a<>b>c< これは >ですよ",
    "a<s", "1 <", "途中まで<smile", "<silently><silent-mode>今日の Silent Hill。", "<intent 未完", "<int", "<rec", "<local_", "<recallx><recall-x><local_tasks>"
  ]) {
    assert.deepEqual(parseConversationReply(text), { recallOnly: false, speechText: text, requests: [] });
    assert.equal(stream(text.split("")).sentences.join(""), text);
  }
  for (const value of [null, undefined, 7, {}]) assert.deepEqual(parseConversationReply(value), { recallOnly: false, speechText: "", requests: [] });
});

test("一括・逐次とも、有効な思い出しの目印と余白だけの応答を区別する", () => {
  /** @type {Array<[string, boolean]>} */
  const cases = [
    ["<recall 前回>", true], [" \u200b<recall 3>2 の記録>\n<recall 次>　", true],
    ["", false], ["<recall>", false], ["<recall \u200b>", false], ["<recall 未完", false],
    ["<recall 前回><recall>", false], ["<recall 前回><recall 未完", false],
    ["<silent><recall 前回>", false], ["<recall 前回><s", false], ["<recall 前回><local_task 資料>", false],
    ["先に。<recall 前回>", false], ["<recall 前回>続き", false]
  ];
  for (const [text, expected] of cases) {
    assert.equal(parseConversationReply(text).recallOnly, expected, text);
    const buffer = createIncrementalSentenceTagBuffer();
    for (const ch of text) {
      buffer.append(ch);
      buffer.finishMessage();
    }
    buffer.flush();
    assert.equal(buffer.isRecallOnly(), expected, text);
  }
});

test("句読点・依頼の開始で先行する文を渡す。依頼以外の山括弧では文を分けない", () => {
  const b = createIncrementalSentenceTagBuffer();
  assert.deepEqual(b.append("はい。次").sentences, ["はい。"]);
  assert.deepEqual(b.append("です！うん<nod><intent>ね<recal").sentences, ["次です！"]);
  assert.deepEqual(b.append("l").sentences, []);
  assert.deepEqual(b.append(" まだ。未完").sentences, ["うん<nod><intent>ね"]);
  assert.deepEqual(b.append(">それで？<local_task 資料").sentences, ["それで？"]);
  assert.deepEqual(b.flush(), { sentences: [], requests: [] });
  assert.deepEqual(stream(["先<recall", "x>後"]).sentences, ["先<recallx>後"]);
  assert.deepEqual(stream(["😀<recall 用件>後"]).sentences, ["😀後"]);
  assert.deepEqual(stream(["先<local_task 調査>後"]).sentences, ["先", "後"]);
});

test("どの2分割、1文字ずつ、分割なしでも本文、文の区切り、依頼と位置が一致する", () => {
  for (const text of [
    "最初です。次です！最後", "前置き<intent 自由な間>一文。<smile>二文。<intent>地の文<recall 続き>\n<unknown>",
    "前<recall 3>2 の話>3 > 2だ。<local_task a<b の話><recall 次>またね！",
    "😀<local_task A>ok<smile><recall B><local_task C>末尾<",
    "<recall A><recall B>間<local_task 資料 x >= 3>後ろ。<local_task 次>",
    "前<local_task 調査。まだ秘密\r\n後。<recall>終わり<local_task",
    "<recall 未閉じ<local_task 次>本文<recall A<recallx>>",
    "<recallx><recall-x><recall:秘密><local_task!秘密>後", "見てくる<recall 未完<smile>",
    "前<recall A>3>2 の話。<intent>後<local_task 資料>比較 1 < 2 > 0"
  ]) {
    const expected = stream([text]);
    assert.deepEqual({ recallOnly: false, speechText: expected.sentences.join(""), requests: expected.requests }, parseConversationReply(text), text);
    assert.deepEqual(stream(text.split("")), expected, text);
    for (let i = 0; i <= text.length; i += 1) {
      assert.deepEqual(stream([text.slice(0, i), text.slice(i)]), expected, text + " / " + i);
    }
  }
});

test("沈黙の目印だけを取り除き、本文と既存の依頼の順序・原文の位置を保つ", () => {
  const reply = "先に<silent><recall 前回>聞くよ。<s\u200bi len t><local_task 資料>最後";
  const expected = {
    speechText: "先に聞くよ。最後",
    requests: [
      { word: "recall", request: "前回", position: reply.indexOf("<recall") },
      { word: "local_task", request: "資料", position: reply.indexOf("<local_task") }
    ]
  };
  assert.deepEqual(parseConversationReply(reply), { ...expected, recallOnly: false });
  for (let i = 0; i <= reply.length; i++) {
    const { sentences, requests } = stream([reply.slice(0, i), reply.slice(i)]);
    assert.deepEqual({ speechText: sentences.join(""), requests }, expected);
  }
});

test("確定した文と依頼は再度 flush しても、次のメッセージを受けても重複しない", () => {
  const b = createIncrementalSentenceTagBuffer();
  const first = b.append("一言<recall 前回>");
  assert.deepEqual([...first.requests, ...b.flush().requests], [{ word: "recall", request: "前回", position: 2 }]);
  assert.deepEqual(b.flush(), { sentences: [], requests: [] });
  assert.deepEqual(b.append("次。").sentences, ["次。"]);
  assert.deepEqual(b.flush(), { sentences: [], requests: [] });
});
