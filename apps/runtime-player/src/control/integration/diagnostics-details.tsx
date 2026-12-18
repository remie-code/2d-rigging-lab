import { useEffect, useState, type ReactNode } from "react";
import { ChevronRight, type LucideIcon } from "lucide-react";
import type { RuntimePlayerBrowserSourceStatus } from "../../preload/browser-source-status-contract";
import type { RuntimePlayerControlChannelStatus } from "../../preload/channel-bridge-contract";
import type { RuntimePlayerStageStateSnapshot } from "../../preload/runtime-player-bridge-contract";
import { diagnosticText } from "./diagnostics-data";

export function DiagnosticDetail({ icon: Icon, title, hint, children }: {
  icon: LucideIcon; title: string; hint: string; children: ReactNode;
}) {
  return <details className="diagnostic-detail">
    <summary aria-label={title}><Icon aria-hidden="true" size={22} />{title}
      <span>{hint}</span><ChevronRight aria-hidden="true" size={20} />
    </summary>
    <div>{children}</div>
  </details>;
}

export function DiagnosticRows({ rows }: {
  rows: readonly (readonly [string, string | number | null | undefined])[];
}) {
  return <dl className="diagnostic-rows">
    {rows.map(([label, value]) => <div key={label}>
      <dt>{label}</dt><dd>{typeof value === "string" ? diagnosticText(value) : value ?? "未取得"}</dd>
    </div>)}
  </dl>;
}

export function measure(value: number | undefined | null, unit = "ms") {
  return value == null ? "未測定" : value.toFixed(1) + " " + unit;
}

export function BrowserDetails({ status, showFrames }: { status: RuntimePlayerBrowserSourceStatus; showFrames: boolean }) {
  const request = status.requestDiagnostics;
  const stage = request?.lastStageRequest;
  const asset = request?.lastAssetRequest;
  const reject = request?.lastWsUpgradeRejected;
  const boot = status.latestClientDiagnostic;
  const renderer = status.latestRendererDiagnostics;
  const metrics = renderer?.renderMetrics;
  const lastFrame = status.latestFrame;
  const model = status.runtimeExport;
  const frame = status.stageDisplayState?.frame;
  const reasons = {
    "unsupported-protocol": "非対応の版です。OBSのブラウザソースを更新してください。",
    "invalid-url": "アドレス不正", "wrong-path": "パス不正", "missing-token": "認証情報なし",
    "invalid-token": "認証失敗", "missing-websocket-key": "WebSocketキーなし"
  };
  const bootEvent = {
    "html-inline-boot": "HTML起動", "module-script-tag-injected": "スクリプト追加",
    "module-entry-started": "モジュール開始", "client-start-called": "起動要求",
    "ws-open-attempt": "接続試行", "window-error": "ウィンドウエラー", "unhandled-rejection": "非同期処理エラー"
  };
  return <>
    <h3>Browser Source</h3>
    <DiagnosticRows rows={[
      ["サーバー", { starting: "起動中", running: "稼働中", stopped: "停止中", error: "エラー" }[status.state]],
      ["待受アドレス", status.bindAddress], ["ポート", status.port],
      ["推奨OBSサイズ", frame && frame.pixelWidth + " × " + frame.pixelHeight],
      ["接続数", status.connectedClientCount],
      ["ローカル描画", !showFrames ? "2Dは対象外" : status.connectedClientCount ? "接続中は一時停止" : "切断後、約2秒で再開"],
      ["ステージ要求", stage ? stage.statusCode + "　" + stage.requestedAtIso : "要求なし"],
      ["素材要求", asset ? [asset.routeKind, asset.statusLabel, asset.statusCode, asset.requestedAtIso].join("　") : "要求なし"],
      ["WebSocket接続", request?.lastWsConnectedAtIso ?? "未接続"],
      ["WebSocket切断", request?.lastWsDisconnectedAtIso ?? "なし"],
      ["WebSocket拒否", reject ? [reasons[reject.reason], reject.statusCode, reject.rejectedAtIso].join("　") : "なし"],
      ["クライアント起動", boot ? [bootEvent[boot.event], boot.reportedAtIso, diagnosticText(boot.message ?? "")].join("　") : "未取得"],
      ["起動元", boot?.source ? [boot.source, boot.line, boot.column].filter(v => v != null).join(":") : "未取得"],
      ["WebGL2", renderer ? { available: "利用可能", unavailable: "利用不可", unknown: "未確認" }[renderer.webgl2Available] : null],
      ["クライアント心拍", status.lastClientHeartbeatAtIso], ["サーバー心拍", status.lastServerHeartbeatAtIso],
      ["サーバーエラー", status.errorMessage ?? "なし"]
    ]} />
    {showFrames && <DiagnosticRows rows={[
      ["Runtime Export", model && { empty: "未読込", loading: "読込中", loaded: "読込済み", error: "読込失敗" }[model.state]],
      ["最終フレーム", lastFrame ? "#" + lastFrame.sequence + "　" + lastFrame.producedAtIso : "未受信"],
      ["描画状態", renderer ? [{ idle: "待機中", rendering: "描画中", loading: "読込中", error: "エラー" }[renderer.renderStatus], diagnosticText(renderer.message ?? "")].join("　") : null],
      ["ブラウザ側のモデル", renderer ? renderer.runtimeExportLoaded ? "読込済み" : "未読込" : null],
      ["フレーム経過", measure(renderer?.frameAgeMs)],
      ["ソース時刻のFPS", measure(renderer?.sourceFps ?? renderer?.fps, "fps")],
      ["描画回数", metrics?.renderCount], ["rAF間隔", measure(metrics?.lastRafDeltaMs)],
      ["描画時間", measure(metrics?.lastRenderDurationMs)]
    ]} />}
  </>;
}

export function ModelDetails({ metadata, stage, name }: {
  metadata: Pick<RuntimePlayerBrowserSourceStatus["runtimeExport"], "summary" | "loadedAtIso"> | undefined;
  stage: RuntimePlayerStageStateSnapshot | null; name: string;
}) {
  const model = metadata?.summary;
  const bounds = stage?.stageWindow?.bounds;
  return <DiagnosticRows rows={[
    ["表示中の姿", name], ["モデル", model?.modelDisplayName], ["リビジョン", model?.packageRevision],
    ["読込時刻", metadata?.loadedAtIso],
    ["描画オブジェクト", model?.drawableCount], ["メッシュ", model?.meshCount],
    ["パラメータ", model?.parameterCount], ["マスク", model?.maskCount],
    ["ステージ位置・寸法", bounds && [bounds.x + ", " + bounds.y, bounds.width + " × " + bounds.height].join("　")],
    ["ステージ描画", stage?.stageView?.renderStatus && { empty: "待機中", ready: "準備完了", warning: "警告", error: "エラー" }[stage.stageView.renderStatus.status]],
    ["ステージの動き", stage?.stageMotion?.settings && (stage.stageMotion.settings.enabled ? "オン" : "オフ")],
    ["窓の保存先", stage?.persistence?.storageLabel], ["更新時刻", stage?.persistence?.updatedAtIso],
    ["保存の警告", stage?.persistence ? stage.persistence.warningMessages?.join("　") || "なし" : null]
  ]} />;
}

export function activeOverlays(status: RuntimePlayerControlChannelStatus, now: number) {
  const elapsed = Math.max(0, now - Date.parse(status.updatedAtIso));
  return status.activeOverlays.map(row => ({
    ...row, remainingTtlMs: Math.ceil(row.remainingTtlMs - elapsed)
  })).filter(row => row.remainingTtlMs > 0);
}

export function ChannelDetails({ status }: { status: RuntimePlayerControlChannelStatus }) {
  const [now, setNow] = useState(Date.now);
  const overlays = activeOverlays(status, Math.max(now, Date.now()));
  const connected = status.connection.kind === "connected";
  const running = connected && overlays.length > 0;
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(timer);
  }, [running]);
  if (!status.available) return <p>Channelを利用できません。</p>;
  return <>
    <h3>Channel</h3>
    <DiagnosticRows rows={[
      ["接続状態", status.error ? "エラー" : { closed: "停止中", open: "接続待ち", connected: "接続済み" }[status.connection.kind]],
      ["プロトコル版", status.connection.kind === "connected" ? status.connection.protocolVersion : "未接続"]
    ]} />
    <h3>上書き中のスロット</h3>
    {running ? <ul>{overlays.map(row => <li key={row.slotId}>
      {diagnosticText(row.slotId)} = {row.value}　残り {row.remainingTtlMs} ms
    </li>)}</ul> : <p>上書きなし</p>}
    <h3>今回の起動中の履歴（直近20件）</h3>
    {status.recentEvents.length === 0 ? <p>履歴なし</p> :
      <ol>{status.recentEvents.slice(0, 20).map(event => <li key={event.id}>
        {event.kind === "accepted" ? "受理　" + diagnosticText(event.slotId ?? "") + " = " + (event.value ?? "未取得") :
          event.kind === "rejected" ? "拒否　" + diagnosticText(event.code ?? "不明") :
            event.kind === "connected" ? "接続" : "切断"}
      </li>)}</ol>}
  </>;
}
