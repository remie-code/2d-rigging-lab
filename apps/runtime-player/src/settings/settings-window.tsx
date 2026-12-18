import { Component, useCallback, useRef, useState, type ComponentType, type ReactNode } from "react";
import { Activity, Link2, Scan, ScanFace, SlidersHorizontal, UserRound, type LucideIcon } from "lucide-react";
import { CharacterIdentity, CharacterPage } from "../control/selection";
import { TrackingPage, MotionPage } from "../control/motion";
import { FramingPage, OutputsPage, DiagnosticsPage } from "../control/integration";
import { SettingsWarnings } from "./settings-warnings";
import { ShowStageButton } from "../control/player-root";
import { PlayerButton, SettingsPage } from "../control/control-window-components";
import type { PlayerSurfaceProps, SettingsPageId } from "../control/player-ui";

type Route = {
  id: SettingsPageId;
  label: string;
  icon: LucideIcon;
  Page: ComponentType<PlayerSurfaceProps>;
};

const routes: readonly Route[] = [
  { id: "characters", label: "キャラクター", icon: UserRound, Page: CharacterPage },
  { id: "tracking", label: "トラッキング", icon: ScanFace, Page: TrackingPage },
  { id: "motion", label: "動きの調整", icon: SlidersHorizontal, Page: MotionPage },
  { id: "framing", label: "構図・配信枠", icon: Scan, Page: FramingPage },
  { id: "outputs", label: "外部連携", icon: Link2, Page: OutputsPage },
  { id: "diagnostics", label: "診断", icon: Activity, Page: DiagnosticsPage }
];

export function settingsRoutes({ capabilities }: PlayerSurfaceProps) {
  return routes.filter(route => route.id !== "tracking" || capabilities.tracking);
}

export class SettingsPageBoundary extends Component<{ title: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return <SettingsPage title={this.props.title}>
      <div className="settings-warning" role="alert">
        このページを表示できません。もう一度お試しください。
        <PlayerButton onClick={() => this.setState({ failed: false })}>再試行</PlayerButton>
      </div>
    </SettingsPage>;
  }
}

export function SettingsWindow(props: PlayerSurfaceProps) {
  const [requested, setRequested] = useState<SettingsPageId>("characters");
  const body = useRef<HTMLElement>(null);
  const visible = settingsRoutes(props);
  const { id, label, Page } = visible.find(route => route.id === requested) ?? routes[0]!;
  const openPage = useCallback((target: SettingsPageId) => {
    if (target === "tracking" && !props.capabilities.tracking) return;
    setRequested(target);
    body.current?.focus();
  }, [props.capabilities.tracking]);
  return <main className="settings-shell">
    <aside className="settings-sidebar">
      <div className="settings-identity" data-testid="player-identity"><CharacterIdentity {...props} /></div>
      <nav data-testid="settings-nav" aria-label="設定">
        {visible.map(({ id: target, label: name, icon: Icon }) => <button key={target} type="button"
          aria-current={id === target ? "page" : undefined} onClick={() => setRequested(target)}>
          <Icon size={22} aria-hidden="true"/>{name}
        </button>)}
      </nav>
      <ShowStageButton showStage={props.showStage}/>
    </aside>
    <section data-testid="settings-body" className="settings-body" aria-label={label} ref={body} tabIndex={-1}>
      <SettingsPageBoundary title={label} key={id}>
        <SettingsWarnings {...props} page={id} openPage={openPage}/>
        <Page {...props} openPage={openPage}/>
      </SettingsPageBoundary>
    </section>
  </main>;
}
