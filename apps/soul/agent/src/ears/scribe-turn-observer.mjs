// 接続ごとに未確定の候補を最大1件だけ保持する。文字列は照合時に破棄。
export function createTurnObserver(now = () => performance.now()) {
  let pending = null;
  let eagerCount = 0, resumedCount = 0;
  let lastProbability = null, silenceStart = null;
  function reset() {
    pending = lastProbability = silenceStart = null;
    eagerCount = resumedCount = 0;
  }
  return {
    reset,
    signal(type, text, probability) {
      if (type === "partial_transcript") lastProbability = probability;
      if (type === "eager_end_of_turn" && text.trim()) {
        eagerCount++;
        pending = { text, at: now() };
      }
      if (type === "turn_resumed" && pending) {
        resumedCount++;
        pending = null;
      }
    },
    vad(event, padMs) {
      if (event.type === "speechStart") silenceStart = null;
      if (event.type === "speechEnd") {
        silenceStart = event.reason === "silence" ? event.endMs - padMs : null;
      }
    },
    commit(text, streamMs) {
      const observation = {
        eagerCount, resumedCount, lastProbability, chars: [...text].length,
        leadMs: pending ? Math.max(0, Math.round(now() - pending.at)) : null,
        matched: pending ? pending.text === text : null,
        localSilenceMs: silenceStart == null ? null : Math.max(0, Math.round(streamMs - silenceStart))
      };
      reset();
      return observation;
    }
  };
}
