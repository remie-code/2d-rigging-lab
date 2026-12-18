import type { CharacterSelection } from "./selection";
import type { RuntimePlayerWindowContext } from "../preload/runtime-player-bridge-contract";

export type SettingsPageId = "characters" | "tracking" | "motion" | "framing" | "outputs" | "diagnostics";

export type PlayerSurfaceProps = {
  readonly capabilities: RuntimePlayerWindowContext["capabilities"];
  readonly selection: CharacterSelection | null;
  readonly notify: (message: string, tone?: "success" | "error" | "info") => void;
  readonly showStage: () => void;
  readonly openPage?: (page: SettingsPageId) => void;
};

// A bridge failure may echo a private endpoint. Only the explicit reveal
// controls on the settings page should display Browser Source or Channel URLs.
export function notificationText(message: string): string {
  return message
    .replace(/\b(?:https?|wss?):\/\/\S+/gi, "（URLは非表示）")
    .replace(/\b(?:[\w-]*token|api[_-]?key|secret)\b["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s&,;]+)/gi, "（認証情報は非表示）")
    .replace(/\bBearer\s+\S+/gi, "（認証情報は非表示）");
}
