// @ts-check
import { intuitionCompletion } from "./visual-intuition.mjs";

/** @typedef {"off" | "low" | "standard" | "high"} VoiceLevel */
/** @type {readonly { value: VoiceLevel; label: string }[]} */
export const voiceLevelOptions = [
  { value: "off", label: "切" }, { value: "low", label: "控えめ" },
  { value: "standard", label: "標準" }, { value: "high", label: "敏感" }
];

/** @param {unknown} level @returns {level is VoiceLevel} */
export function validVoiceLevel(level) {
  return voiceLevelOptions.some(option => option.value === level);
}

/** @param {any} value @returns {{ stream: VoiceLevel; discord: VoiceLevel }} */
export function normalizeVoiceIntuitionSettings(value) {
  return {
    stream: validVoiceLevel(value?.stream) ? value.stream : "standard",
    discord: validVoiceLevel(value?.discord) ? value.discord : "standard"
  };
}

// このログに言葉、窓名、画像、例外メッセージは残さない。
/** @param {any} event @returns {{ text: string; failure?: string } | null} */
function stage(event) {
  switch (event?.kind) {
    case "marked": return {
      text: "いつもと違う声に気づいた" + (Number.isFinite(event.strength) ? " ・ 強さ " + event.strength.toFixed(2) : "")
    };
    case "words": switch (event.outcome) {
      case "heard": return { text: "その一言を聞き取った" };
      case "discarded": return { text: "その一言は咳と判定" };
      case "lost": return { text: "その一言を聞き取れなかった" };
      default: return null;
    }
    case "ready": return { text: "確定・思考を保留" };
    case "joined": return { text: "通常の応答に合流して思考開始" };
    case "thinking": return { text: "思考開始" };
    case "completed": return event.reason === "intuition-stale" ? { text: "失効したため中止" } : intuitionCompletion(event);
    case "expired": return { text: "時間が過ぎて失効" };
    case "dropped": return { text: "見送り" };
    default: return null;
  }
}

/** @param {any} event */
export function voiceIntuitionLogView(event) {
  const entry = stage(event);
  if (!entry) return null;
  const venue = event.venue === "stream" ? "配信" : event.venue === "discord" ? "Discord" : "";
  return {
    whoText: "直感", markerText: "·", text: [venue, "声", entry.text].filter(Boolean).join(" ・ "),
    ...(entry.failure && { failure: entry.failure, safeCause: entry.text })
  };
}
