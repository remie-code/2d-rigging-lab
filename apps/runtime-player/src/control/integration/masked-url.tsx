import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import { PlayerButton } from "../control-window-components";

export function MaskedUrl({ url, label }: { url: string; label: string }) {
  const [visible, setVisible] = useState<string | null>(null);
  const shown = visible === url;
  const Icon = shown ? EyeOff : Eye;
  return <div className="integration-secret">
    <span>{label}</span>
    <input readOnly aria-label={label} value={shown ? url : "••••••••••••"}/>
    <PlayerButton variant="ghost" aria-label={label + (shown ? "を隠す" : "を表示")} aria-pressed={shown}
      onClick={() => setVisible(shown ? null : url)}><Icon size={18} aria-hidden="true" /></PlayerButton>
  </div>;
}
