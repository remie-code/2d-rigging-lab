// @ts-check
import { BARGE_IN_NOTE, KILL_NOTE } from "./barge-in.mjs";
import { PROGRESSIVE_INTERRUPTION_NOTE } from "./fire-orchestrator.mjs";
import { hasSpeechContent, parseConversationReply } from "./incremental-sentence-tag-buffer.mjs";
import { NG_BLOCKED_NOTE } from "./ng-words.mjs";

/** @typedef {import("../ears/transcript-buffer.mjs").TranscriptEntry} TranscriptEntry */
/** @typedef {{ venue: "stream" | "discord"; roleId: string; generation: number }} ConversationScope */
/** @typedef {Readonly<ConversationScope & { seq: number; appendedAtMs: number; speaker: "you" | "soul" | "viewer"; text: string; speakerId?: string }>} LongTermUtterance */

/** 正本が残した発声済みの接頭辞だけを使う。人の発言やコメントには適用しない。
 * @param {string} text */
function spokenText(text) {
  if (text === NG_BLOCKED_NOTE) return "";
  for (const note of [BARGE_IN_NOTE, KILL_NOTE, PROGRESSIVE_INTERRUPTION_NOTE]) {
    if (text.endsWith(note)) {
      text = text.slice(0, -note.length).trimEnd();
      break;
    }
  }
  return parseConversationReply(text).speechText;
}

/**
 * 正本・場・ロール・接続世代ごとに一度購読する。解除後は未通知分も捨てる。
 * 既に始まった照合の完了時には受け手が世代を再確認する。
 * @param {ConversationScope & {
 *   buffer: Pick<ReturnType<typeof import("../ears/transcript-buffer.mjs").createTranscriptBuffer>, "onAppend" | "size">;
 *   onUtterance: (utterance: LongTermUtterance) => unknown;
 * }} options
 * @returns {() => void}
 */
export function observeLongTermConversation({ buffer, venue, roleId, generation, onUtterance }) {
  if ((venue !== "stream" && venue !== "discord") || typeof roleId !== "string" || !roleId.trim() ||
      !Number.isSafeInteger(generation) || generation < 0 || typeof onUtterance !== "function") {
    throw new TypeError("Invalid long-term conversation subscription.");
  }
  // onAppend の通知中に購読が交代しても、既に積まれた行を新しい世代に渡さない。
  const firstSeq = buffer.size();
  let active = true;
  /** @type {Map<string, string>} */
  const speakers = new Map();
  /** @type {TranscriptEntry[]} */
  let pending = [];

  /** @param {TranscriptEntry} entry */
  async function deliver({ seq, appendedAtMs, speaker, text, speakerId }) {
    if (speaker !== "you" && speaker !== "soul" && speaker !== "viewer") return;
    if (speaker === "soul") {
      if (speakerId && speakerId !== roleId) return;
      text = spokenText(text);
    }
    if (!hasSpeechContent(text)) return;
    // Discord のユーザー ID は正本の外へ出さず、購読中だけ同じ参加者を区別する。
    let alias;
    if (venue === "discord" && speaker === "you" && speakerId) {
      if (!speakers.has(speakerId)) speakers.set(speakerId, `speaker-${speakers.size + 1}`);
      alias = speakers.get(speakerId);
    }
    await onUtterance(Object.freeze({
      venue, roleId, generation, seq, appendedAtMs, speaker, text, ...(alias ? { speakerId: alias } : {})
    }));
  }

  function flush() {
    // 先行する別の購読者が同期的に追記すると内側の行が先に届く。開始順だけを揃え、完了は待たない。
    const batch = pending;
    pending = [];
    for (const entry of batch.sort((a, b) => a.seq - b.seq)) {
      if (!active) break;
      void deliver(entry).catch(() => { /* 照合の失敗で正本・後続の発言を止めない。 */ });
    }
  }

  const unsubscribe = buffer.onAppend((entry) => {
    if (entry.seq < firstSeq || entry.spoken === false || entry.speaker === "event" || entry.speaker === "game") return;
    if (pending.push(entry) === 1) queueMicrotask(flush);
  });
  return () => {
    if (!active) return;
    active = false;
    unsubscribe();
    pending = [];
    speakers.clear();
  };
}
