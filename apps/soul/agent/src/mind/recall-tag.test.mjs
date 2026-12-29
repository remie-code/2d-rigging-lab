// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { CONTROL_TAG_WORDS, scanControlTag } from "./recall-tag.mjs";
import { parseConversationReply } from "./incremental-sentence-tag-buffer.mjs";

test("依頼の語と別の単語を区別する。確定していない接頭辞は逐次受信でだけ保留する", () => {
  assert.deepEqual(CONTROL_TAG_WORDS, ["recall", "local_task"]);
  for (const word of CONTROL_TAG_WORDS) {
    for (let n = 0; n < word.length; n += 1) {
      const prefix = "<" + word.slice(0, n);
      assert.equal(scanControlTag(prefix, 0, false)?.kind, "incomplete");
      assert.equal(scanControlTag(prefix, 0, true), null);
    }
    for (const suffix of ["x", "-x", "_x", "2"]) {
      assert.equal(scanControlTag("<" + word + suffix + " 内容>", 0), null);
    }
  }
});

test("空白をまとめ、出現順と元の文字位置を保持する", () => {
  const reply = "😀<local_task  A  の\t話 >合間<recall B><local_task C>";
  assert.deepEqual(parseConversationReply(reply), {
    recallOnly: false, speechText: "😀合間",
    requests: [
      { word: "local_task", request: "A の 話", position: 2 },
      { word: "recall", request: "B", position: reply.indexOf("<recall") },
      { word: "local_task", request: "C", position: reply.lastIndexOf("<local_task") }
    ]
  });
});

for (const word of CONTROL_TAG_WORDS) {
  test(word + " の前後にある比較、山括弧、未閉じの本文を依頼に含めない", () => {
    for (const [request, after] of [
      ["資料1", "3 > 2 だし、4 > 3 だ。"], ["A", "3>2>1だ。"],
      ["前回", "3 > 2 の話。"], ["前回", "3>2"], ["A", "3 > 2"], ["A", "3>2"], ["A", "ok<smile>"],
      ["前回", "本文<未知語>"], ["前回", "続き<intent 何か>"],
      ["前回", "<look-away>またね"], ["前回", "a<b かつ c>d"],
      ["前回", "<s\u200bmile><未知"], ["前回", ">後ろ。"]
    ]) {
      const before = "a < b。<お知らせ>";
      assert.deepEqual(parseConversationReply(before + "<" + word + " " + request + ">" + after), {
        recallOnly: false, speechText: before + after,
        requests: [{ word, request, position: before.length }]
      });
    }
  });

  test(word + " の閉じの後の数字を次の山括弧の左辺にしない", () => {
    for (const body of ["<a>", "<1>", "<s\u200bmile>", "<b 備考>", "<nod>", "<unknown>", "<意図>", "<intent>", "<look-away>"]) {
      for (const number of ["3", " 3", "3 ", " 3 "]) {
        for (const next of CONTROL_TAG_WORDS) {
          const reply = "前<" + word + " 資料1>" + number + body + "後。<" + next + " 次>";
          assert.deepEqual(parseConversationReply(reply), {
            recallOnly: false, speechText: "前" + number + body + "後。",
            requests: [
              { word, request: "資料1", position: 1 },
              { word: next, request: "次", position: reply.lastIndexOf("<") }
            ]
          });
        }
      }
      for (const unfinished of ["本命A", "資料1 "]) {
        assert.deepEqual(parseConversationReply("前<" + word + " " + unfinished + body + "後。"), {
          recallOnly: false, speechText: "前" + body + "後。", requests: []
        });
      }
    }
  });

  test(word + " の中の比較は声に出さず、次の本文を残す", () => {
    for (const request of ["気温 > 30 の記録", "x>0 かつ y<1 の行", "気温 < -5 の記録", "a<b の話", "3>2 の話", "3 > 2 の話", "条件 a < b", "資料A x >= 3 の行"]) {
      assert.deepEqual(parseConversationReply("一言<" + word + " " + request + ">続き<未知>"), {
        recallOnly: false, speechText: "一言続き<未知>", requests: [{ word, request, position: 2 }]
      });
    }
  });

  test(word + " の未完・不正・空は実行せず、次の行や次の依頼を保つ", () => {
    for (const tail of ["", ">", "  >", ":秘密>", "秘密>", " 秘密。まだ未完", " a<b の話", " 秘密\n", " 秘密\r"]) {
      const reply = "先に<" + word + tail;
      assert.deepEqual(parseConversationReply(reply), { recallOnly: false, speechText: "先に" + tail.replace(/[^\r\n]/g, ""), requests: [] });
    }
    const reply = "先に<" + word + " 秘密<recall 次>\r\nその後";
    assert.deepEqual(parseConversationReply(reply), {
      recallOnly: false, speechText: "先に\r\nその後",
      requests: [{ word: "recall", request: "次", position: reply.lastIndexOf("<recall") }]
    });
    for (const text of ["<smile>", "<nod>またね", "<look-camera>次", "<未知語>", "<custom>続き", "<intent 意図>"]) {
      assert.deepEqual(parseConversationReply("先に<" + word + " 未完A" + text), { recallOnly: false, speechText: "先に" + text, requests: [] });
    }
  });
}
