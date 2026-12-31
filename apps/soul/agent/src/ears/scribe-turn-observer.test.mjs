import test from "node:test";
import assert from "node:assert/strict";
import { createTurnObserver } from "./scribe-turn-observer.mjs";
import { scribeTurnUsageRecord } from "../mind/session-usage-log.mjs";
import { summarize } from "../../scripts/report-scribe-turns.mjs";

test("再接続で候補を捨て、無音はパッドを除いた音声時刻で測る", () => {
  const o = createTurnObserver();
  o.signal("eager_end_of_turn", "未確定", .7);
  o.reset();
  o.vad({type:"speechEnd", reason:"silence", endMs:530}, 30);
  o.signal("partial_transcript", "はい", .4);
  const row = scribeTurnUsageRecord({...o.commit("はい", 2000), text:"本文", triggerSeq:0});
  assert.equal(row.localSilenceMs, 1500);
  assert.equal(row.matched, null);
  assert.equal(row.eagerCount, 0);
  assert.equal("text" in row, false);
  assert.equal(summarize([row]).delayed, 1);
  assert.equal(o.commit("別", 2400).localSilenceMs, null);
});

test("実際の返事だけで推定し、確定文が違う場合は短縮ゼロ", () => {
  const turn = {type:"scribe-turn", eagerCount:2, resumedCount:1, leadMs:800, matched:true, triggerSeq:0};
  const reply = {type:"latency", causeType:"speak-now", brain:"codex-63-astra", spoken:true,
    sttEngine:"elevenlabs", judgeMs:300, llmFirstMs:400, triggerSeq:0};
  const s = summarize([turn, {...turn,triggerSeq:1,matched:false}, reply, {...reply,triggerSeq:1},
    {...reply,spoken:false}, {...reply,triggerSeq:2}]);
  assert.deepEqual(s.leads,[800]);
  assert.equal(s.eager,4);
  assert.equal(s.resumed,2);
  assert.deepEqual(s.replies,[{decision:300,both:700,extra:400},{decision:0,both:0,extra:0}]);
});
