import { useCallback, useEffect, useState, type ComponentType } from "react";
import { AlertTriangle, Check, Info, Minus, Settings, X, Monitor, ExternalLink } from "lucide-react";
import type { RuntimePlayerWindowContext } from "../preload/runtime-player-bridge-contract";
import { PlayerButton } from "./control-window-components";
import { notificationText, type PlayerSurfaceProps } from "./player-ui";
import { useCharacterSelection } from "./selection";

type Notice = { message: string; tone: "success" | "error" | "info" };

export function PlayerTitleBar({ settings, notify }: {
  settings: boolean;
  notify: PlayerSurfaceProps["notify"];
}) {
  const run = (action: "openSettings" | "minimize" | "close") => {
    void window.runtimePlayer.windows[action]().catch(() => {
      notify(action === "openSettings" ? "設定を開けません。もう一度お試しください。" : "ウィンドウを操作できません。", "error");
    });
  };
  return <header className="player-titlebar" data-testid="player-titlebar">
    <svg className="player-mark" aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 1 24 6 12 11 0 6zM0 12l4.4-1.85L12 13.3l7.6-3.15L24 12l-12 5zM0 18l4.4-1.85L12 19.3l7.6-3.15L24 18l-12 5z"/>
    </svg>
    <strong>Runtime Player</strong>
    {settings && <span className="player-title-suffix">設定</span>}
    <div className="player-window-actions">
      {!settings && <button type="button" aria-label="設定" title="設定" onClick={() => run("openSettings")}><Settings /></button>}
      <button type="button" aria-label="最小化" title="最小化" onClick={() => run("minimize")}><Minus /></button>
      <button type="button" aria-label={settings ? "設定を閉じる" : "終了"} title={settings ? "設定を閉じる" : "終了"}
        onClick={() => run("close")}><X /></button>
    </div>
  </header>;
}

export function ShowStageButton({ showStage }: Pick<PlayerSurfaceProps, "showStage">) {
  return <button type="button" className="player-show-stage" data-testid="player-stage" onClick={showStage}>
    <Monitor aria-hidden="true" />ステージを表示<ExternalLink aria-hidden="true" />
  </button>;
}

function Surface({ context, notify, Content }: {
  context: RuntimePlayerWindowContext;
  notify: PlayerSurfaceProps["notify"];
  Content: ComponentType<PlayerSurfaceProps>;
}) {
  const selection = useCharacterSelection();
  const showStage = useCallback(() => {
    void window.runtimePlayer.stageView.focusStage().then(result => {
      if (result.result === "error") notify("ステージを表示できません。もう一度お試しください。", "error");
    }, () => notify("ステージを表示できません。もう一度お試しください。", "error"));
  }, [notify]);
  return <Content capabilities={context.capabilities} selection={selection} notify={notify} showStage={showStage} />;
}

// A closed/retried window must never accept a late role lookup.
export function readSurface(
  surface: RuntimePlayerWindowContext["surface"],
  read: () => Promise<RuntimePlayerWindowContext>,
  ready: (context: RuntimePlayerWindowContext) => void,
  failed: () => void
) {
  let active = true;
  void read().then(next => {
    if (!active) return;
    if (next?.surface === surface && typeof next.capabilities?.tracking === "boolean" &&
      typeof next.capabilities.channel === "boolean" && next.capabilities.tracking !== next.capabilities.channel) {
      ready(next);
    } else failed();
  }, () => { if (active) failed(); });
  return () => { active = false; };
}

export function PlayerRoot({ surface, Content }: {
  surface: RuntimePlayerWindowContext["surface"];
  Content: ComponentType<PlayerSurfaceProps>;
}) {
  const [context, setContext] = useState<RuntimePlayerWindowContext | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const notify = useCallback<PlayerSurfaceProps["notify"]>((message, tone = "info") => {
    setNotice({ message: notificationText(message), tone });
  }, []);
  useEffect(() => readSurface(surface, window.runtimePlayer.windows.getContext, setContext, () => setFailed(true)),
    [surface, attempt]);
  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(null), notice.tone === "error" ? 6000 : 3000);
    return () => window.clearTimeout(timeout);
  }, [notice]);
  const Icon = notice?.tone === "error" ? AlertTriangle : notice?.tone === "success" ? Check : Info;
  return <div data-player-surface={surface} className="player-window">
    <PlayerTitleBar settings={surface === "settings"} notify={notify} />
    {context ? <Surface context={context} notify={notify} Content={Content}/> :
      <div role="status" className="player-loading">
        {failed ? <>入力機能を確認できません。
          <PlayerButton onClick={() => { setFailed(false); setAttempt(n => n + 1); }}>入力を再確認</PlayerButton>
        </> : "読み込み中…"}
      </div>}
    {notice && <div className={`player-toast player-toast-${notice.tone}`} role={notice.tone === "error" ? "alert" : "status"}>
      <Icon aria-hidden="true"/><span>{notice.message}</span>
      <button type="button" aria-label="通知を閉じる" onClick={() => setNotice(null)}><X /></button>
    </div>}
  </div>;
}
