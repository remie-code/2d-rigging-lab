import { Link2, RotateCw } from "lucide-react";
import type { RuntimePlayerControlChannelStatus } from "../../preload/channel-bridge-contract";
import type { OutputKind, OutputStatus, RuntimePlayerOutputStatus } from "../../preload/output-bridge-contract";
import { PlayerButton, PlayerStatus } from "../control-window-components";
import type { PlayerSurfaceProps } from "../player-ui";
import { useRevisionStatus } from "./revision-status";
import "./main-strips.css";

export function channelDisplay(status: RuntimePlayerControlChannelStatus | null, failed: boolean) {
  if (failed) return { label: "取得失敗", action: "再試行", tone: "error" } as const;
  if (!status) return { label: "確認中", action: "開始", tone: "neutral" } as const;
  const kind = status.connection.kind;
  const active = kind !== "closed";
  if (status.error || status.autoOpen === null) {
    return { label: active ? "停止失敗" : "待受失敗", action: "再試行", tone: "error" } as const;
  }
  const label = kind === "connected" ? "接続済み" : active ? "接続待ち" : "停止中";
  const warning = status.settingsError ? "未保存" : status.temporaryPort ? "一時ポート" : null;
  return {
    label: warning ? label + "・" + warning : label,
    action: active ? "停止" : "開始",
    tone: warning ? "warning" : active ? "success" : "neutral"
  } as const;
}

export function ChannelStrip({ capabilities }: PlayerSurfaceProps) {
  const api = window.runtimePlayer.channel;
  const { value, failed, pending, request } = useRevisionStatus(api);
  if (!capabilities.channel) return null;
  const display = channelDisplay(value, failed);
  const busy = pending || value?.busy;
  const reason = failed ? "待受状態を取得できません。再試行してください。" :
    value?.error ?? value?.settingsError ??
    (value?.temporaryPort ? "通常のポートが使用中です。設定の外部連携で一時URLを確認してください。" : null);
  function act() {
    if (failed || !value) return void request();
    const open = value.connection.kind === "closed";
    void request(async () => (await (open ? api.openChannel() : api.closeChannel())).status);
  }
  return <div className="player-channel-strip">
    <Link2 size={22} aria-hidden="true" />
    <span className="player-channel-name">Cockpit</span>
    <span role="status">
      <PlayerStatus tone={display.tone}>{busy && value ? "処理中" : display.label}</PlayerStatus>
    </span>
    <PlayerButton disabled={busy || (!failed && !value?.available)} onClick={act}
      aria-describedby={reason ? "player-channel-details" : undefined}
      aria-label={"Channel の待受を" + display.action}>{display.action}</PlayerButton>
    {reason && <span id="player-channel-details" className="player-output-details" tabIndex={0}>{reason}</span>}
  </div>;
}

const outputNames = { browser: "Browser Source", spout2: "Spout2" } as const;
const states = {
  running: "出力中", stopped: "停止中", starting: "開始中", stopping: "停止処理中",
  restoring: "復元中", error: "失敗"
} satisfies Record<OutputStatus["state"], string>;

export function outputDisplay(status: RuntimePlayerOutputStatus, threeD: boolean) {
  const all: OutputKind[] = ["spout2", "browser"];
  const routes = all.map(key => {
    const route = status[key];
    const transparent = key === "browser" && threeD && route.state === "running";
    const running = !transparent && route.state === "running";
    const change = ["starting", "restoring", "stopping"].includes(route.state);
    const issue = route.error ? "失敗" : route.settingsError ? (route.state === "error" ? "読込失敗" : "未保存")
      : route.state === "error" ? "失敗" : null;
    const state = transparent ? "透過中" : states[route.state];
    const name = outputNames[key];
    const short = key === "browser" ? "Browser" : name;
    const details = [name + " " + state, issue, route.error, route.settingsError].filter(Boolean).join("　");
    return { key, name, short, running, state, change, issue, details, transparent };
  });
  const split = routes.some(item => item.issue || item.change || item.transparent);
  const running = routes.filter(item => item.running);
  const label = running.length === 2 ? "Spout2・Browser 出力中"
    : running[0] ? running[0].name + " 出力中" : "映像出力 停止中";
  return { label, routes, split, details: routes.map(item => item.details).join("\n"), running: running.length > 0 };
}

export function OutputSummary({ selection }: PlayerSurfaceProps) {
  const api = window.runtimePlayer.outputs;
  const { value, failed, pending, request } = useRevisionStatus(api);
  if (failed) return <div className="player-output-summary">
    <PlayerStatus tone="error">出力の取得失敗</PlayerStatus>
    <PlayerButton onClick={() => void request()} disabled={pending}>再試行</PlayerButton>
  </div>;
  if (!value) return <PlayerStatus>出力を確認中</PlayerStatus>;
  const info = outputDisplay(value, selection?.status.displayedKind === "3d");
  return <div className={"player-output-summary" + (info.split ? " is-split" : "")}
    role="group" aria-label="映像出力" tabIndex={info.routes.some(item => item.issue) ? undefined : 0}
    aria-describedby="player-output-details">
    {info.split ? info.routes.map(item => item.issue
      ? <PlayerButton key={item.key} variant="ghost" disabled={pending} aria-describedby="player-output-details"
          aria-label={item.name + " " + item.issue + "、再試行"} onClick={() => void request(() => api.retry(item.key))}>
          <RotateCw size={15} aria-hidden="true" /><span>{item.short}<br />{item.issue}</span>
        </PlayerButton>
      : <span key={item.key} className={"player-output-route " + (item.running ? "is-running" : "is-muted")}>
          {item.short}<br />{item.state}
        </span>)
      : <PlayerStatus tone={info.running ? "success" : "neutral"}>{info.label}</PlayerStatus>}
    <span id="player-output-details" className="player-output-details" tabIndex={0}>{info.details}</span>
  </div>;
}
