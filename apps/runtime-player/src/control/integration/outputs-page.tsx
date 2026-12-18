import { Copy, ExternalLink, Globe, Link2, RotateCw } from "lucide-react";
import { useState } from "react";
import { browserFallbackPortLabel, type OutputKind, type RuntimePlayerOutputApi, type RuntimePlayerOutputStatus } from "../../preload/output-bridge-contract";
import type { RuntimePlayerBrowserSourceStatus } from "../../preload/browser-source-status-contract";
import { PlayerButton, PlayerStatus, PlayerSwitch, SaveStatus, SettingsPage } from "../control-window-components";
import type { PlayerSurfaceProps } from "../player-ui";
import { channelDisplay, outputDisplay } from "./main-strips";
import { MaskedUrl } from "./masked-url";
import { useRevisionStatus } from "./revision-status";
import { useDiagnosticSource } from "./diagnostics-data";
import "./settings.css";

type Notify = PlayerSurfaceProps["notify"];
type FailedOperations = Partial<Record<OutputKind, boolean | "retry">>;

export function sendOutputOperation(api: RuntimePlayerOutputApi, kind: OutputKind, requested: boolean | "retry") {
  return requested === "retry" ? api.retry(kind) : api.setEnabled(kind, requested);
}

export async function copyValue(text: string, label: string, notify: Notify) {
  try {
    await navigator.clipboard.writeText(text);
    notify(label + "をコピーしました", "success");
  } catch {
    notify(label + "をコピーできませんでした。もう一度お試しください。", "error");
  }
}

export function CopyField({ text, label, secret, notify }: {
  text: string | null; label: string; secret: boolean; notify: Notify;
}) {
  return <div className="integration-copy">
    {secret && text ? <MaskedUrl url={text} label={label}/> :
      <><span>{label}</span><input aria-label={label} readOnly value={text || "利用できません"}/></>}
    <PlayerButton variant="ghost" aria-label={label + "をコピー"} disabled={!text}
      onClick={() => { if (text) void copyValue(text, label, notify); }}><Copy size={18} aria-hidden="true"/></PlayerButton>
  </div>;
}

export function OutputRoutes({ status, browser, threeD, notify, busy, errors, operate }: {
  status: RuntimePlayerOutputStatus; browser: RuntimePlayerBrowserSourceStatus | null;
  threeD: boolean; notify: Notify;
  busy: Partial<Record<OutputKind, boolean>>; errors: FailedOperations;
  operate: (kind: OutputKind, enabled?: boolean) => void;
}) {
  const compact = outputDisplay(status, threeD);
  return <>{compact.routes.map(item => {
    const kind = item.key;
    const route = status[kind];
    const Icon = kind === "spout2" ? ExternalLink : Globe;
    const blocked = route.state === "restoring" || busy[kind] === true;
    const fallback = browser?.statusLabel === browserFallbackPortLabel;
    const url = route.state === "running" && browser?.state === "running" ? browser.browserSourceUrl : null;
    return <div className="integration-route" key={kind}>
      <div className="settings-row">
        <h3><Icon size={20} aria-hidden="true"/>{item.name}</h3>
        <div className="integration-tools">
          <PlayerStatus tone={item.issue ? "error" : item.running ? "success" : "neutral"}>
            {item.state}{item.issue && item.issue !== item.state && "・" + item.issue}
          </PlayerStatus>
          <PlayerSwitch checked={route.enabled} label={item.name} disabled={blocked}
            onChange={enabled => operate(kind, enabled)} />
        </div>
      </div>
      {kind === "spout2"
        ? <CopyField label="送信名" text={status.senderName} secret={false} notify={notify}/>
        : <>
          <CopyField label="ソースURL" text={url} secret notify={notify}/>
          <p className="settings-note">{threeD ? "3Dでは透明になります。映像出力にはSpout2を使用してください。" :
            "2Dモデルで利用できます。"} OBS推奨サイズ　{status.frame.pixelWidth} × {status.frame.pixelHeight} px</p>
          {fallback && url && <p className="integration-warning">一時ポートで待受中です。このURLを使うか、通常のポートを空けてBrowser Sourceを再起動してください。</p>}
        </>}
      {(item.issue || errors[kind] !== undefined) && <div className="integration-failure">
        <span role="alert">{[route.error, route.settingsError, errors[kind] !== undefined && "操作結果を確認できませんでした。"].filter(Boolean).join(" ")}</span>
        <PlayerButton aria-label={item.name + "を再試行"} disabled={blocked} onClick={() => operate(kind)}>
          <RotateCw size={16} aria-hidden="true"/>再試行
        </PlayerButton>
      </div>}
    </div>;
  })}</>;
}

function useChannelSettings() {
  const api = window.runtimePlayer.channel;
  const channel = useRevisionStatus(api);
  const status = channel.value;
  const [attempt, setAttempt] = useState<boolean | null>(null);
  const display = channelDisplay(status, channel.failed);
  const open = status?.connection.kind === "closed";
  const disabled = channel.pending || !status?.available || status.busy;
  function save(value: boolean) {
    setAttempt(value);
    void channel.request(async () => (await api.setAutoOpen(value)).status);
  }
  function toggle() {
    if (channel.failed) return void channel.request();
    void channel.request(async () => (await (open ? api.openChannel() : api.closeChannel())).status);
  }
  return { status, failed: channel.failed, display, disabled, save, toggle,
    pending: channel.pending || status?.busy, attempt };
}

function ChannelSettings({ channel, notify }: { channel: ReturnType<typeof useChannelSettings>; notify: Notify }) {
  const { status, failed, display, disabled, save, toggle, attempt } = channel;
  return <section className="settings-section integration-channel">
    <div className="settings-row">
      <h3><Link2 size={20} aria-hidden="true"/>Cockpit</h3>
      <div className="integration-tools">
        <PlayerStatus tone={display.tone}>{display.label}</PlayerStatus>
        <PlayerButton disabled={!failed && disabled} onClick={toggle}>
          {failed ? "状態を再取得" : "待受を" + display.action}
        </PlayerButton>
      </div>
    </div>
    <div className="settings-row">起動時に待受を開始
      <PlayerSwitch label="起動時に待受を開始" checked={status?.autoOpen === true}
        disabled={disabled || status?.autoOpen == null} onChange={save}/>
    </div>
    <CopyField text={status?.endpointUrl ?? null} label="Channel URL" secret notify={notify}/>
    {status?.temporaryPort && <p className="integration-warning">一時ポートを使用中です。通常のポートを空け、待受を停止して再開すると元に戻せます。</p>}
    {status?.error && <p role="alert" className="integration-warning">{status.error}</p>}
    {status?.settingsError && <div className="integration-failure">
      <span role="alert">{status.settingsError}</span>
      {status.autoOpen !== null && <PlayerButton disabled={disabled} onClick={() => save(attempt ?? !status.autoOpen)}>
        保存を再試行
      </PlayerButton>}
    </div>}
  </section>;
}

export function OutputsPage(props: PlayerSurfaceProps) {
  return props.capabilities.channel ? <WithChannel {...props}/> : <OutputSettings {...props}/>;
}

function WithChannel(props: PlayerSurfaceProps) {
  return <OutputSettings {...props} channel={useChannelSettings()}/>;
}

function OutputSettings({ selection, notify, channel, openPage }: PlayerSurfaceProps & {
  channel?: ReturnType<typeof useChannelSettings>;
}) {
  const { outputs, browserSource } = window.runtimePlayer;
  const output = useRevisionStatus(outputs);
  const browser = useDiagnosticSource(true, browserSource.getStatus, browserSource.onStatusChanged);
  const [busy, setBusy] = useState<Partial<Record<OutputKind, boolean>>>({});
  const [errors, setErrors] = useState<FailedOperations>({});
  const status = output.value;
  async function operate(kind: OutputKind, enabled?: boolean) {
    if (busy[kind]) return;
    const requested = enabled ?? errors[kind] ?? "retry";
    setBusy(previous => ({ ...previous, [kind]: true }));
    try {
      output.receive(await sendOutputOperation(outputs, kind, requested));
      setErrors(previous => {
        const next = { ...previous };
        delete next[kind];
        return next;
      });
    } catch {
      setErrors(previous => ({ ...previous, [kind]: requested }));
    } finally {
      setBusy(previous => ({ ...previous, [kind]: false }));
    }
  }
  const routes = status ? [status.spout2, status.browser] : [];
  const readError = output.failed || browser.failed || channel?.failed ||
    channel?.status?.autoOpen === null || routes.some(item => item.state === "error" && item.settingsError && !item.error);
  const saving = Object.values(busy).some(Boolean) || output.pending || channel?.pending ||
    routes.some(item => item.saving || ["restoring", "starting", "stopping"].includes(item.state));
  const unsaved = routes.some(item => item.settingsError) || channel?.status?.settingsError;
  const footer = readError ? <SaveStatus state="read-error" message="対象の欄から再試行してください"/>
    : Object.keys(errors).length ? <SaveStatus state="dirty" message="操作結果を確認してください"/>
    : unsaved ? <SaveStatus state="save-error" />
    : !status || !browser.value || (channel && !channel.status) ? <span>確認中…</span>
    : <SaveStatus state={saving ? "saving" : "saved"}/>;
  return <SettingsPage title="外部連携" className="integration-page" footer={footer}>
    <section className="settings-section">
      <h2>映像出力</h2>
      {status && <OutputRoutes status={status} browser={browser.value} threeD={selection?.status.displayedKind === "3d"}
        notify={notify} busy={busy} errors={errors} operate={(kind, enabled) => void operate(kind, enabled)}/>}
      {output.failed && <PlayerButton onClick={() => void output.request()}>出力状態を再取得</PlayerButton>}
      {browser.failed && <PlayerButton onClick={browser.retry}>ソースURLを再取得</PlayerButton>}
    </section>
    {channel && <ChannelSettings channel={channel} notify={notify}/>}
    <details className="integration-details"><summary>OBSの設定と接続情報</summary>
      <p className="settings-note">OBSにブラウザソースを追加し、コピーしたURLと推奨サイズを指定します。透過用のCSSを保ち、テスト中は非表示時のシャットダウンとシーン切替時の再読込を無効にします。構図を保つにはOBS上の表示の高さを揃えてください。</p>
      <p className="settings-note">接続数　{browser.value?.connectedClientCount ?? "確認中"}</p>
      {openPage && <PlayerButton onClick={() => openPage("diagnostics")}>診断を開く</PlayerButton>}
    </details>
  </SettingsPage>;
}
