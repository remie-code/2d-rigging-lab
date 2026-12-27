// @ts-check
import { isCodexBrainId } from "../../mind/brains.mjs";

/**
 * 会話用の頭だけに渡す。閉場時に選択中のロールを引き直さず、セッションを作った時点の
 * ロール（Discord の場での一時指定も含む）に固定する。直接音声の一時スレッドは復元だけ。
 * @param {ReturnType<typeof import("./short-term-memory.mjs").createCockpitShortTermMemory>} memory
 * @param {string} brain
 * @param {string} roleId
 * @param {boolean} ephemeral
 */
export function conversationMemoryOptions(memory, brain, roleId, ephemeral) {
  if (!isCodexBrainId(brain)) return {};
  return {
    shortTermMemory: memory.forSession(roleId, ephemeral),
    ...(brain === "codex-63-astra" ? { reflectionRoleId: roleId } : {})
  };
}

/**
 * 設定変更に伴う前のセッションの最終保存には時間がかかる。その間に場を閉じた、
 * VC を移動した、音声モードを変えた場合は、待っていた発話の入力を新しい接続に渡さない。
 * @param {object} deps
 * @param {() => number | null} deps.openGeneration 閉場中・開閉の途中は null。
 * @param {() => unknown} deps.discordPlayer 配信のときは null。VC 退出・移動で差し替わる。
 * @param {ReturnType<typeof import("./conversation-audio-mode.mjs").createConversationAudioMode>} deps.audioMode
 * @param {() => Promise<void>} deps.applySettings 古いセッションがあれば保存して畳む。
 * @param {() => void} [deps.applyOutput] 保存待ち中の変更も含め、出力デバイスと器の URL を揃える。
 */
export function createConversationFirePreparation({ openGeneration, discordPlayer, audioMode, applySettings, applyOutput }) {
  return async () => {
    const generation = openGeneration();
    if (generation == null) throw new Error("場が開いていません");
    const outlet = discordPlayer();
    const audio = audioMode.capture();
    await applySettings();
    if (generation !== openGeneration() || outlet !== discordPlayer() || audioMode.isStale(audio)) {
      throw new Error("応答の準備中に場か音声の接続が変わりました");
    }
    applyOutput?.();
  };
}
