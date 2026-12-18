import { useEffect, useState } from "react";
import type { RuntimeExportApi } from "../preload/runtime-export-bridge-contract";
import { CharacterPicker } from "./selection";
import { TrackingStrip } from "./motion";
import { ChannelStrip, OutputSummary } from "./integration";
import type { PlayerSurfaceProps } from "./player-ui";
import { ShowStageButton } from "./player-root";
import { PlayerButton } from "./control-window-components";

// One restore per Control renderer lifetime, including React StrictMode remounts.
const restores = new WeakMap<RuntimeExportApi, ReturnType<RuntimeExportApi["restoreLastDirectory"]>>();
export function restoreOnStartup(api: RuntimeExportApi) {
  const existing = restores.get(api);
  if (existing) return existing;
  const restore = api.restoreLastDirectory({ reason: "startup" });
  restores.set(api, restore);
  return restore;
}

export function CompactPlayer(props: PlayerSurfaceProps) {
  const [restoreFailed, setRestoreFailed] = useState(false);
  useEffect(() => {
    let active = true;
    // The character picker owns normal model errors. Keep a separate retry for IPC failure.
    void restoreOnStartup(window.runtimePlayer.runtimeExport).catch(() => {
      if (active) setRestoreFailed(true);
    });
    return () => { active = false; };
  }, []);
  function retry() {
    setRestoreFailed(false);
    void window.runtimePlayer.runtimeExport.restoreLastDirectory({ reason: "retry" })
      .catch(() => setRestoreFailed(true));
  }
  return <>
    <main data-testid="player-body" className="player-body">
      <div data-testid="player-identity" className="player-identity">
        {restoreFailed ? <div className="player-loading" role="alert">前回の姿を復元できません。
          <PlayerButton onClick={retry}>再試行</PlayerButton></div> : <CharacterPicker {...props} />}
      </div>
      {props.capabilities.tracking && <div className="player-tracking"><TrackingStrip {...props} /></div>}
      {props.capabilities.channel && <div className="player-channel" data-testid="player-connection"><ChannelStrip {...props} /></div>}
    </main>
    <footer data-testid="player-footer" className="player-footer">
      <div className="player-output"><OutputSummary {...props} /></div>
      <ShowStageButton showStage={props.showStage} />
    </footer>
  </>;
}
