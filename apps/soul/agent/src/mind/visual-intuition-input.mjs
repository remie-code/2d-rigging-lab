// @ts-check

/** @typedef {{tick: number; jpegBase64: string; width: number; height: number; capturedAtMs: number; offsetMs: number}} IntuitionFrame */
/** @typedef {{frames: IntuitionFrame[]; isCurrent: () => boolean; title?: string}} IntuitionSnapshot */
/** @typedef {{intuition?: IntuitionSnapshot; intuitionOnly?: boolean; canSpeakForIntuition?: () => boolean; longTerm?: import("./fire-memory-input.mjs").LongTermInput}} IntuitionOptions */

/**
 * Keep a claimed set of images independent of subsequent observations. Only
 * the observation owner can validate the window generation and image ages.
 * @param {IntuitionOptions} options
 * @param {() => boolean} ownsVenue
 * @param {Pick<ReturnType<typeof import("./fire-memory-input.mjs").createFireMemory>, "hasPassage" | "canRecall">} memory
 */
export function claimIntuition(options, ownsVenue, memory) {
  const snapshot = options.intuition;
  const only = options.intuitionOnly === true;
  const standaloneLong = only && !snapshot && !!options.longTerm;
  const frames = snapshot?.frames?.map((frame) => ({ ...frame })) ?? [];
  const valid = frames.length > 0 && frames.every((frame, i) =>
    Boolean(frame.jpegBase64) && Number.isFinite(frame.capturedAtMs) &&
    (!i || frame.capturedAtMs > frames[i - 1].capturedAtMs));
  const isCurrent = () => {
    try { return standaloneLong ? memory.hasPassage() : valid && ownsVenue() && snapshot?.isCurrent() === true; }
    catch { return false; }
  };
  // Speech permission can be revoked during preparation or inference. Never
  // turn an already muted thought into a spoken one when toggling back on.
  let allowed = only;
  const permission = () => {
    try { allowed &&= options.canSpeakForIntuition?.() === true; }
    catch { allowed = false; }
    return allowed;
  };
  permission();
  const canSpeak = () => permission() && isCurrent();
  const instruction = () => {
    const times = frames.map(({ capturedAtMs }) => capturedAtMs - frames[0].capturedAtMs);
    const origin = standaloneLong ? "" : "今、ふと画面の変化が気になりました。あなた自身の直感です。" +
      (frames.length > 1 ? "最初の画像がその瞬間で、残りはその後の様子です。" : "画像はその瞬間です。") +
      "画像は古い順で、最初の瞬間からの経過時間（ミリ秒）は [" + times.join(", ") + "] です。";
    if (!only) return origin + "会話への返事を優先し、気になったことも一緒に考えてください。";
    return origin + (permission()
      ? "話したいことがあれば、自然に話してください。黙って見守っていても構いません。"
      : "今は声に出さずに見守り、気になったことをこの後の会話のために覚えておいてください。" +
        (memory.canRecall()
          ? "返すのは <silent> か、記録を読み返したい場合は <recall 頼みごと> だけです。他の担当には頼めません。"
          : "返すのは <silent> だけです。"));
  };
  return { only, standaloneLong, frames, isCurrent, ownsVenue, canSpeak, instruction, title: snapshot?.title || "指定窓" };
}
