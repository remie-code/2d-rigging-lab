import { useEffect, useRef, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { PlayerButton } from "../control-window-components";
import { InputDiagnosticsPanel } from "../input-diagnostics-panel";
import { PerformanceDiagnosticsPage } from "../performance-diagnostics-page";
import type { PlayerSurfaceProps } from "../player-ui";
import { diagnosticJson, diagnosticText, useDiagnosticSource } from "./diagnostics-data";
import { ChannelDetails } from "./diagnostics-details";
import "./diagnostics-page.css";

export function DiagnosticsPage(props: PlayerSurfaceProps) {
  const { selection } = props;
  const status = selection?.status;
  const pending = !selection || selection.pending || status?.loading;
  const kind = status?.displayedKind;
  const disabled = pending ? "姿を確認しています。" : kind === "3d"
    ? "3Dはフレーム計測の対象外です。2Dの姿で計測できます。"
    : kind !== "2d" ? "2Dの姿を選択してください。" : null;
  // Changing the displayed model disposes the subscriptions, clipboard work
  // and timer together, before accepting samples for the next model.
  return <DiagnosticSession key={JSON.stringify([kind, status?.displayedModelId, disabled])}
    {...props} disabled={disabled} />;
}

function DiagnosticSession({ capabilities, selection, notify, disabled }: PlayerSurfaceProps & {
  disabled: string | null;
}) {
  const api = window.runtimePlayer;
  const active = disabled === null;
  const tracking = capabilities.tracking;
  const stage = useDiagnosticSource(active, api.stageView.getState, api.stageView.onStateChanged);
  const metrics = useDiagnosticSource(active, api.stageView.getRenderMetrics, api.stageView.onRenderMetricsChanged);
  const runtime = useDiagnosticSource(active, api.runtimeExport.getStatus, api.runtimeExport.onStatusChanged);
  const browser = useDiagnosticSource(true, api.browserSource.getStatus, api.browserSource.onStatusChanged);
  const input = useDiagnosticSource(tracking, api.input.getStatus, api.input.onStatusChanged);
  const diagnostics = useDiagnosticSource(tracking, api.input.getDiagnostics, api.input.onDiagnosticsChanged);
  const channel = useDiagnosticSource(capabilities.channel, api.channel.getStatus, api.channel.onStatusChanged);
  const errors = [
    ["ステージ", stage], ["描画", metrics], ["Browser Source", browser], ["入力", input],
    ["入力診断", diagnostics], ["Channel", channel], ["モデル", runtime]
  ] as const;
  const [copying, setCopying] = useState(false);
  const live = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  async function copy(text?: string) {
    if (copying) return;
    setCopying(true);
    try {
      const content = text ?? diagnosticJson(await api.input.copyDiagnostics());
      if (!live.current) return;
      await navigator.clipboard.writeText(content);
      if (live.current) notify(text ? "計測結果をコピーしました。" : "入力診断をコピーしました。", "success");
    } catch {
      if (live.current) notify("コピーできませんでした。もう一度お試しください。", "error");
    } finally {
      if (live.current) setCopying(false);
    }
  }
  const model = selection?.list?.models.find(m => m.modelId === selection.status.displayedModelId);
  const name = diagnosticText(model?.name ?? (selection?.status.displayedKind === "2d" ? "未登録の姿" : "未選択"));
  const snapshot = diagnostics.value;
  const embedded = input.value?.diagnostics;
  const latest = (embedded?.updatedAtIso ?? "") > (snapshot?.updatedAtIso ?? "") ? embedded : snapshot;
  return <PerformanceDiagnosticsPage
    inputStatus={input.value} stageState={stage.value} nativeStageMetrics={metrics.value}
    browserSourceStatus={browser.value} onCopyReport={copy} copying={copying}
    runtimeExport={runtime.value}
    disabledReason={disabled} modelName={name} tracking={capabilities.tracking}
    feedback={errors.map(([label, source]) => source.failed &&
      <div key={label} className="settings-row settings-warning" role="alert">
        <span><AlertTriangle aria-hidden="true" size={18}/>{label}の情報を取得できません。</span>
        <PlayerButton onClick={source.retry}>{label}を再取得</PlayerButton>
      </div>)}>
    {tracking && <InputDiagnosticsPanel status={input.value} diagnostics={latest ?? null}
      copy={() => void copy()} copying={copying} />}
    {capabilities.channel && channel.value && <ChannelDetails status={channel.value}/>}
  </PerformanceDiagnosticsPage>;
}
