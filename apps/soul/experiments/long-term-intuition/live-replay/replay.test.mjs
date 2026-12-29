import assert from "node:assert/strict";
import test from "node:test";
import { NG_BLOCKED_NOTE } from "../../../agent/src/mind/ng-words.mjs";
import { reconstruct, selectGroup } from "./observations.mjs";
import { priorDiaryFiles } from "./snapshot.mjs";
import { replay } from "./replay.mjs";

const row = (at, ...lines) => ({ at, text: lines.join("\n") });
const roleId = "fixture";

test("判定入力だけを記録時刻順に並べ、5分を超えた地点で群を分ける", () => {
  const start = Date.parse("2026-12-26T04:24:01Z");
  const records = [600001, 0, 300000].map(ms => ({
    recordedAt: new Date(start + ms).toISOString(), text: "you: 未発話",
    decisionInput: { sentence: "soul: 生成候補", recentConversation: "you: 確定" }
  }));
  records.push({ recordedAt: records[0].recordedAt, text: "you: 未受理" });
  assert.deepEqual(selectGroup(records), [row(start, "you: 確定"), row(start + 300000, "you: 確定")]);
});

test("窓の重複・縮小を除き、同時刻の反復を順序通りに残し、未来を混ぜない", async () => {
  const a = "you: 先頭", b = "soul: 相槌", c = "viewer(名前): 反復";
  const input = [row(0, a, b), row(100, a, b), row(200, b), row(300, b, c, c), row(500, c, c, a)];
  const { utterances, stats } = await reconstruct(input, roleId);
  assert.deepEqual(utterances.map(u => [u.appendedAtMs, u.text]), [[300, "反復"], [300, "反復"], [500, "先頭"]]);
  assert.equal(stats.repeats, 1);
  assert.equal(stats.tiedRows, 2);
  assert.deepEqual((await reconstruct(input.slice(0, 4), roleId)).utterances, utterances.slice(0, 2));
});

test("初回と不連続な窓、30秒超空白後の不確かな行を数えて除外", async () => {
  const { utterances, stats } = await reconstruct([
    row(0, "you: 先頭"), row(30001, "you: 先頭", "you: 不明"), row(40000, "you: 別の窓"),
    row(70000, "you: 別の窓", "soul: 返事")
  ], roleId);
  assert.deepEqual(utterances.map(u => u.text), ["返事"]);
  assert.deepEqual([stats.baseline, stats.disconnected, stats.gapWindows, stats.gapRows], [2, 1, 1, 1]);
});

test("画面・解釈不能な行は窓ごと捨て、出来事・NG・制御行を会話に入れない", async () => {
  const a = "you: 始まり";
  const { utterances, stats } = await reconstruct([
    row(0, a), row(100, a, "［ゲーム画面］", "you: ゲーム内の行"), row(200, a, "不明な行"), row(300, a),
    row(400, a, "event: 入室", "soul: " + NG_BLOCKED_NOTE, "soul: <recall 試験>", "soul: 声<recall 試験>")
  ], roleId);
  assert.deepEqual(utterances.map(u => u.text), ["声"]);
  assert.deepEqual([stats.malformed, stats.events, stats.excluded], [2, 1, 2]);
});

test("配信日以降の日記、目次、写真を除外する", () => {
  const files = ["棚/2026-12-25-2.md", "2026-12-25T23-59-59.md", "2026-12-26.md", "2026-12-27-1.md",
    "目次.md", "_photos/2026-12-25.md"].map(path => ({ path }));
  assert.deepEqual(priorDiaryFiles(files), files.slice(0, 2));
});

test("実際の発生制御で3閾値を独立再生し、同一発言の生照合だけを共有、本文・IDは出力しない", async () => {
  let calls = 0;
  const index = {
    async match() {
      calls++;
      return { ok: true, candidates: [{ experienceId: "private", revision: "a".repeat(64), sentenceStart: 0, z: 4.5, similarity: .5 }],
        encoded: 1, reused: 1, encodeMs: 10, dtwMs: 2 };
    },
    async readPassage() { return { date: "private", source: "private", excerpt: "private" }; }
  };
  const { utterances } = await reconstruct([row(0, "you: 先頭"),
    row(10, "you: 先頭", ...Array.from({ length: 9 }, (_, i) => "you: " + i))], roleId);
  const result = await replay(index, { roleId }, utterances);
  assert.equal(calls, 2);
  assert.equal(result.matches, calls);
  assert.deepEqual(result.runs.map(r => r.reasons.accepted ?? 0), [1, 1, 0]);
  assert.equal(result.timing.totalMs.n, 2);
  assert.ok(!JSON.stringify(result).includes("private"));
});

test("追加5条件で短文、正規化後の4文字一致、同一窓内の重複を本文なしで数える", async () => {
  const index = {
    async match() {
      return { ok: true, candidates: [{ experienceId: "private", revision: "a".repeat(64), sentenceStart: 0, z: 7.75, similarity: .7 }],
        encoded: 2, reused: 0, encodeMs: 10, dtwMs: 2 };
    },
    async readPassage() { return { date: "private", source: "private", excerpt: "昨日はabcd。" }; }
  };
  const { utterances } = await reconstruct([
    row(0, "you: 先頭"), row(1, "you: 先頭", ...Array(6).fill("you: あ"), "you: ＡＢ-ＣＤ。", "soul: abcd　！")
  ], roleId);
  const result = await replay(index, { roleId }, utterances, true);
  assert.deepEqual(result.runs.map(r => r.reasons.accepted ?? 0), [1, 1, 1, 1, 0]);
  assert.equal(result.shortMatched, 1);
  assert.deepEqual(result.runs[3].lexical, { short: 1, allShort: 1, overlap: 1, maxRepeated: 1, maxRepeatedOverlap: 1 });
  assert.deepEqual(result.runs[4].lexical, { short: 0, allShort: 0, overlap: 0, maxRepeated: 0, maxRepeatedOverlap: 0 });
  assert.doesNotMatch(JSON.stringify(result), /private|abcd|昨日|ＡＢ/);
});
