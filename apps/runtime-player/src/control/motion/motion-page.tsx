import { useRef, useState } from "react";
import { PlayerButton, SettingsPage } from "../control-window-components";
import type { PlayerSurfaceProps } from "../player-ui";
import { MotionFooter } from "./motion-controls";
import { DynamicsPanel, PhysiologyPanel } from "./motion-tuning";
import { MappingPanel } from "./motion-mapping";
import "./motion-page.css";

const trackingTabs = ["表情", "体の動き", "揺れもの"];
const partnerTabs = ["ふだんの仕草", "口の動き", "揺れもの"];

export function MotionPage({ selection, capabilities, openPage }: PlayerSurfaceProps) {
  const [index, select] = useState(0);
  const [host, setHost] = useState<HTMLSpanElement | null>(null);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const labels = capabilities.tracking ? trackingTabs : partnerTabs;
  const status = selection?.status;
  const threeD = status?.displayedKind === "3d";
  if (!status || status.loading || threeD) {
    return <SettingsPage title="動きの調整">
      <div className="settings-row">
        {threeD ? <>
          <span>3Dの動きはモデルに設定されています。</span>
          <PlayerButton onClick={() => openPage?.("tracking")}>トラッキングを開く</PlayerButton>
        </> : "モデルを確認しています…"}
      </div>
    </SettingsPage>;
  }
  const tabs = <div className="motion-tabs" role="tablist" aria-label="動きの種類">
    {labels.map((label, i) => <button type="button" key={label} role="tab" aria-selected={i === index}
      id={i === index ? "motion-current" : undefined} aria-controls="motion-panel" tabIndex={i === index ? 0 : -1}
      ref={button => { buttons.current[i] = button; }}
      onClick={() => select(i)} onKeyDown={event => {
        const next = ({ ArrowRight: (i + 1) % 3, ArrowLeft: (i + 2) % 3, Home: 0, End: 2 } as Record<string, number>)[event.key];
        if (next === undefined) return;
        event.preventDefault();
        select(next);
        buttons.current[next]?.focus();
      }}>{label}</button>)}
  </div>;
  const props = openPage ? { openPage } : {};
  const key = (status.displayedModelId ?? "unregistered") + labels[index];
  return <SettingsPage className="motion-page" title="動きの調整" tabs={tabs}
    footer={<span ref={setHost} className="motion-footer" />}>
    <MotionFooter.Provider value={host}>
      {index === 2 ? <DynamicsPanel key={key} {...props} />
        : capabilities.tracking ? <MappingPanel key={key} {...props} body={index === 1} />
        : <PhysiologyPanel key={key} {...props} speech={index === 1} />}
    </MotionFooter.Provider>
  </SettingsPage>;
}
