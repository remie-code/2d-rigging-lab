// @ts-check
import { StaleIntuitionError } from "./vision-input.mjs";

/** @typedef {{tick: number; jpegBase64: string; width: number; height: number; capturedAtMs: number; offsetMs: number}} IntuitionFrame */
/** @typedef {{frames: IntuitionFrame[]; isCurrent: () => boolean; title?: string}} IntuitionSnapshot */
/** @typedef {{speakerId?: string; atMs: number; readyAtMs?: number; text: string; seq: number | null; screen: IntuitionSnapshot | null; isCurrent: () => boolean}} VoiceSnapshot */
/** @typedef {{intuition?: IntuitionSnapshot; voice?: VoiceSnapshot; intuitionOnly?: boolean; canSpeakForIntuition?: () => boolean; longTerm?: import("./fire-memory-input.mjs").LongTermInput}} IntuitionOptions */

/** @param {() => boolean} check */
function holds(check) {
  try { return check() === true; } catch { return false; }
}

/** @param {IntuitionFrame[]} frames */
function usable(frames) {
  return frames.length > 0 && frames.every((frame, i) =>
    Boolean(frame.jpegBase64) && Number.isFinite(frame.capturedAtMs) &&
    (!i || frame.capturedAtMs > frames[i - 1].capturedAtMs));
}

/** @param {IntuitionFrame[]} frames */
function elapsed(frames) {
  return "[" + frames.map(({ capturedAtMs }) => capturedAtMs - frames[0].capturedAtMs).join(", ") + "]";
}

/** @param {IntuitionFrame[]} frames */
function eyeNote(frames) {
  return "今、ふと画面の変化が気になりました。あなた自身の直感です。" +
    (frames.length > 1 ? "最初の画像がその瞬間で、残りはその後の様子です。" : "画像はその瞬間です。") +
    "画像は古い順で、最初の瞬間からの経過時間（ミリ秒）は " + elapsed(frames) + " です。";
}

/**
 * One line that cannot close its own quotation marks.
 * @param {string} text @param {number} [limit]
 */
function quote(text, limit = Infinity) {
  const letters = [...text.replace(/\s+/g, " ").trim().replaceAll("「", "『").replaceAll("」", "』")];
  return "「" + (letters.length > limit ? letters.slice(0, limit).join("") + "…" : letters.join("")) + "」";
}

/**
 * Point at the noticed words with a short quotation when this turn delivers
 * them. Supply them in full when it does not: delivered earlier, or never recorded.
 * @param {VoiceSnapshot} voice @param {any[]} entries @param {number[]} includedSeqs
 */
function noticedWords(voice, entries, includedSeqs) {
  const entry = voice.seq != null && includedSeqs.includes(voice.seq) && entries.find(({ seq }) => seq === voice.seq);
  return entry ? "気になったのは、上の会話の" + quote(entry.text, 30) + "という一言です。"
    : "気になったのは、少し前の一言" + quote(voice.text) + "です。";
}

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
  const heard = options.voice;
  const voiceAlive = () => !!heard && ownsVenue() && heard.isCurrent() === true;
  const voice = heard && typeof heard.text === "string" && heard.text.trim() && Number.isFinite(heard.atMs) &&
    holds(voiceAlive) ? heard : null;
  // Voice that expired before this point leaves an ordinary reply untouched.
  if (!only && !snapshot && !voice) return null;
  const standaloneLong = only && !snapshot && !heard && !!options.longTerm;
  const eyeFrames = snapshot?.frames?.map((frame) => ({ ...frame })) ?? [];
  const valid = usable(eyeFrames);
  const eyeCurrent = () => holds(() => valid && ownsVenue() && snapshot?.isCurrent() === true);
  const screen = voice?.screen;
  const voiceFrames = screen && usable(screen.frames) ? screen.frames.map((frame) => ({ ...frame })) : [];
  const screenCurrent = () => holds(() => voiceFrames.length > 0 && voiceAlive() && screen?.isCurrent() === true);
  const has = (/** @type {IntuitionFrame[]} */ list, /** @type {IntuitionFrame} */ frame) =>
    list.some(({ capturedAtMs }) => capturedAtMs === frame.capturedAtMs);
  const frames = !voice ? eyeFrames : [
    ...(valid ? eyeFrames : []), ...voiceFrames.filter((frame) => !valid || !has(eyeFrames, frame))
  ].sort((a, b) => a.capturedAtMs - b.capturedAtMs)
    .map((frame, _, all) => ({ ...frame, offsetMs: frame.capturedAtMs - all[all.length - 1].capturedAtMs }));
  // Once its words reach the model, the thirty seconds no longer matter. The
  // venue and the permission to speak still do.
  let voiceSent = false;
  const isCurrent = () => holds(() => {
    if (standaloneLong) return memory.hasPassage();
    return eyeCurrent() || (!!voice && (voiceSent ? ownsVenue() : voiceAlive()));
  });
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
  const closing = () => {
    if (!only) return "会話への返事を優先し、気になったことも一緒に考えてください。";
    return permission()
      ? "話したいことがあれば、自然に話してください。黙って見守っていても構いません。"
      : "今は声に出さずに見守り、気になったことをこの後の会話のために覚えておいてください。" +
        (memory.canRecall()
          ? "返すのは <silent> か、記録を読み返したい場合は <recall 頼みごと> だけです。他の担当には頼めません。"
          : "返すのは <silent> だけです。");
  };
  const instruction = () => (standaloneLong ? "" : eyeNote(frames)) + closing();

  /**
   * @param {VoiceSnapshot} noticed @param {string} words @param {boolean} eye @param {IntuitionFrame[]} shown
   */
  function voiceNote(noticed, words, eye, shown) {
    const eyeFirst = eye && eyeFrames[0].capturedAtMs <= noticed.atMs;
    const origin = !eye ? "今、ふと声が気になりました。あなた自身の直感です。"
      : (eyeFirst ? "今、ふと画面の変化が気になり、そのあと声も気になりました。"
        : "今、ふと声が気になり、そのあと画面の変化も気になりました。") + "どちらもあなた自身の直感です。";
    if (!shown.length) return origin + words;
    const order = "画像は古い順で、最初の画像からの経過時間（ミリ秒）は " + elapsed(shown) + " です。";
    const position = (/** @type {IntuitionFrame[]} */ [first]) =>
      shown.findIndex(({ capturedAtMs }) => capturedAtMs === first.capturedAtMs) + 1;
    const withVoice = voiceFrames.length > 0 && position(voiceFrames) > 0;
    if (!eye) return origin + words + (shown.length > 1
      ? "最初の画像がその瞬間の画面で、最後の画像が今の画面です。" : "画像はその瞬間の画面で、今の画面でもあります。") + order;
    return origin + words + order + "画面の変化が気になった瞬間は" + position(eyeFrames) + "枚目" + (withVoice
      ? "、声が気になった瞬間は" + position(voiceFrames) + "枚目、今の画面は最後の画像です。"
      : (shown.length > 1 ? "で、残りはその後の様子です。" : "です。"));
  }

  /**
   * One turn that carries the voice. Which parts are still valid is decided
   * again right before dispatch, so the text never describes a dropped image.
   * @param {any[]} entries
   * @param {{includedSeqs: number[]}} injection
   * @param {{count: number; text: string; isCurrent?: () => boolean}} [other] The screen an ordinary reply
   *   captured by itself. Omit it to send the noticed screens; a count of 0 means no screen.
   */
  function voiceTurn(entries, injection, other) {
    const noticed = /** @type {VoiceSnapshot} */ (voice);
    const words = noticedWords(noticed, entries, injection.includedSeqs);
    const frameCount = other ? other.count : frames.length;
    const view = () => {
      const ear = holds(voiceAlive), eye = !other && eyeCurrent(), earScreen = !other && screenCurrent();
      const kept = Array.from({ length: frameCount }, (_, i) => i).filter((i) => other
        ? !other.isCurrent || holds(other.isCurrent)
        : (eye && has(eyeFrames, frames[i])) || (earScreen && has(voiceFrames, frames[i])));
      const shown = other ? [] : kept.map((i) => frames[i]);
      const note = ear ? voiceNote(noticed, words, eye, shown) : eye ? eyeNote(shown) : "";
      const text = [note && note + closing(), kept.length ? other?.text : ""].filter(Boolean).join("\n");
      return { ear, alive: ear || eye, kept, text };
    };
    const first = view();
    let kept = first.kept;
    return {
      frameCount, suffix: first.text, kept: () => kept,
      /** @param {any[]} input The images, then the text ending in `suffix`, then any other material. */
      rewrite(input) {
        const now = view();
        if (only && !now.alive) throw new StaleIntuitionError();
        const block = input[frameCount];
        if (!block?.text?.endsWith(first.text)) throw new StaleIntuitionError();
        const text = (block.text.slice(0, block.text.length - first.text.length) + now.text).trimEnd();
        if (!text) throw new StaleIntuitionError();
        voiceSent = now.ear;
        kept = now.kept;
        return [...kept.map((i) => input[i]), { ...block, text }, ...input.slice(frameCount + 1)];
      }
    };
  }

  return {
    only, standaloneLong, frames, isCurrent, ownsVenue, canSpeak, instruction,
    voiceTurn: voice ? voiceTurn : null,
    voiceAlive: () => !!voice && holds(voiceAlive),
    hasScreen: () => eyeCurrent() || screenCurrent(),
    title: snapshot?.title || screen?.title || "指定窓"
  };
}
