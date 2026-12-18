import { useEffect, useRef, useState, type ReactNode } from "react";
import { Copy, FileText, Layers, Play, Square, Timer, Wifi } from "lucide-react";
import { PlayerButton, SettingsPage } from "./control-window-components";
import {
  createPerformanceDiagnosticsCaptureSample, createPerformanceDiagnosticsReport,
  formatPerformanceDiagnosticsReport, type PerformanceDiagnosticsCaptureSample,
  type PerformanceDiagnosticsReport, type PerformanceDiagnosticsTarget,
  type PerformanceDiagnosticsTargetReport
} from "./performance-diagnostics-report";
import {
  BrowserDetails, DiagnosticDetail, DiagnosticRows, measure, ModelDetails
} from "./integration/diagnostics-details";
import { diagnosticText } from "./integration/diagnostics-data";
import type { RuntimeExportStatus } from "../preload/runtime-export-bridge-contract";

type Sources = Omit<Parameters<typeof createPerformanceDiagnosticsCaptureSample>[0], "capturedAtMs">;
type Props = Sources & {
  onCopyReport: (text: string) => void;
  disabledReason?: string | null;
  modelName?: string;
  runtimeExport?: RuntimeExportStatus | null;
  tracking?: boolean;
  copying?: boolean;
  children?: ReactNode;
  feedback?: ReactNode;
};
type Draft = {
  target: PerformanceDiagnosticsTarget;
  startedAtMs: number;
  requestedDurationMs: number;
  samples: PerformanceDiagnosticsCaptureSample[];
  previous: Sources;
};

const targets = { "native-stage": "ステージ", "browser-source": "Browser Source", both: "両方" };
const availability = {
  available: "計測済み", "no-stage": "ステージなし", "no-browser-source-client": "未接続",
  "not-captured": "対象外", "metrics-unavailable": "標本不足"
};

function captureSample(current: Sources, previous?: Sources) {
  const sample = createPerformanceDiagnosticsCaptureSample({ ...current, capturedAtMs: Date.now() });
  // Other bridges can publish many times between two actual renderer reports.
  const renderer = current.browserSourceStatus?.latestRendererDiagnostics;
  const last = previous?.browserSourceStatus?.latestRendererDiagnostics;
  return {
    ...sample,
    nativeStageMetrics: previous?.nativeStageMetrics === current.nativeStageMetrics ? null : sample.nativeStageMetrics,
    browserSource: renderer && last && renderer.receivedAtIso === last.receivedAtIso
      ? { ...sample.browserSource, renderMetrics: null } : sample.browserSource
  };
}

export function PerformanceDiagnosticsPage({
  inputStatus, stageState, nativeStageMetrics, browserSourceStatus, onCopyReport, children,
  disabledReason = null, modelName = "未選択", tracking = true, feedback, copying, runtimeExport
}: Props) {
  const [target, setTarget] = useState<PerformanceDiagnosticsTarget>("native-stage");
  const [seconds, setSeconds] = useState(10);
  const [count, setCount] = useState(0);
  const [report, setReport] = useState<PerformanceDiagnosticsReport | null>(null);
  const draft = useRef<Draft | null>(null);
  const timer = useRef<number | null>(null);
  const running = count > 0;
  const sources = { inputStatus, stageState, nativeStageMetrics, browserSourceStatus };

  useEffect(() => {
    const current = draft.current;
    if (!current) return;
    current.samples.push(captureSample(sources, current.previous));
    current.previous = sources;
    setCount(current.samples.length);
  }, [inputStatus, stageState, nativeStageMetrics, browserSourceStatus]);

  function cancel() {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    draft.current = null;
  }
  useEffect(() => cancel, []);

  function start() {
    if (draft.current || disabledReason) return;
    draft.current = {
      target, startedAtMs: Date.now(), requestedDurationMs: seconds * 1000,
      samples: [captureSample(sources)], previous: sources
    };
    setReport(null);
    setCount(1);
    timer.current = window.setTimeout(finish, seconds * 1000);
  }
  function finish() {
    const current = draft.current;
    if (!current) return;
    const end = Date.now();
    cancel();
    setCount(0);
    setReport(createPerformanceDiagnosticsReport({
      target: current.target, startedAtIso: new Date(current.startedAtMs).toISOString(),
      endedAtIso: new Date(end).toISOString(), durationMs: end - current.startedAtMs,
      requestedDurationMs: current.requestedDurationMs, samples: current.samples
    }));
  }

  const disabled = !!disabledReason;
  const resultTarget = report?.capture.target ?? target;
  const results = [
    ["ステージ", report?.nativeStage], ["Browser Source", report?.browserSource]
  ] as const;
  const selected = results.filter((_, index) => resultTarget === "both" ||
    index === (resultTarget === "native-stage" ? 0 : 1));
  const preview = report && formatPerformanceDiagnosticsReport(report);
  const metadata = runtimeExport?.loaded ? runtimeExport : browserSourceStatus?.runtimeExport;
  const model = !disabled && metadata?.summary;
  const modelLabel = model ? diagnosticText(model.modelDisplayName) + " r" + model.packageRevision : modelName;
  const nativeState = stageState?.stageWindow?.windowState === "destroyed" ? "ステージなし" :
    nativeStageMetrics ? "取得済み　" + nativeStageMetrics.canvasWidth + " × " + nativeStageMetrics.canvasHeight : "描画情報を待っています";
  const browserState = !browserSourceStatus ? "未取得" : !browserSourceStatus.connectedClientCount ? "未接続" :
    browserSourceStatus.latestRendererDiagnostics?.renderMetrics ? "取得済み" : "描画情報を待っています";
  const median = selected[0]?.[1]?.scheduledFrameDurationMs.p50 ?? selected[0]?.[1]?.renderDurationMs.p50;
  const hint = disabled ? "対象外" : median == null ? "未測定" :
    (resultTarget === "both" ? "ステージ " : "") + "中央値 " + measure(median);
  return <SettingsPage title="診断" className="diagnostics-page" actions={
    <PlayerButton disabled={!preview || copying} onClick={() => preview && onCopyReport(preview)}>
      <Copy size={20} aria-hidden="true"/>結果をコピー
    </PlayerButton>
  }>
    <div className="diagnostic-controls">
      <label htmlFor="diagnostic-target">計測対象</label>
      <select id="diagnostic-target" aria-label="計測対象" value={target} disabled={running || disabled}
        onChange={event => setTarget(event.currentTarget.value as PerformanceDiagnosticsTarget)}>
        {Object.entries(targets).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <select aria-label="計測時間" value={seconds} disabled={running || disabled}
        onChange={event => setSeconds(Number(event.currentTarget.value))}>
        <option value={10}>10秒</option><option value={30}>30秒</option>
      </select>
      <PlayerButton variant="primary" onClick={running ? finish : start} disabled={disabled}>
        {running ? <Square size={18} aria-hidden="true"/> : <Play size={20} aria-hidden="true"/>}
        {running ? "計測を停止" : seconds + "秒間計測"}
      </PlayerButton>
    </div>
    {feedback}
    <div className="diagnostic-result">
      <h2 role="status">{disabledReason ?? (running ? "計測中" : "前回の計測結果")}</h2>
      {!disabled && <span className="settings-note">{running ? count + "標本" : report ?
        targets[resultTarget] + "　" + report.capture.durationMs / 1000 + "秒　" + report.capture.sampleCount + "標本" : "未計測"}</span>}
      {(report || running) && <PlayerButton variant="ghost" onClick={() => {
        cancel();
        setReport(null);
        setCount(0);
      }}>クリア</PlayerButton>}
    </div>
    {selected.map(([label, result]) => <div key={label}>
      {resultTarget === "both" && <h3>{label}　{result && availability[result.availability]}</h3>}
      <dl className="diagnostic-fps">
        <Fps label="入力" value={report?.input.inputReceiveFpsLatest} unavailable={!tracking || disabled ? "対象外" : undefined}/>
        <Fps label="反映" value={result?.appliedLiveFrameFps} unavailable={missing(result, disabled)}/>
        <Fps label="描画" value={result?.renderFps} unavailable={missing(result, disabled)}/>
      </dl>
    </div>)}
    <DiagnosticDetail title="フレーム処理時間" hint={hint} icon={Timer}>
      {disabled ? <p>{disabledReason}</p> : <>
        <DiagnosticRows rows={[["ステージ", nativeState], ["Browser Source", browserState]]}/>
        {selected.map(([label, result]) => result && <Timing key={label} label={label} result={result}/>)}
        <h3>比較条件</h3>
        <p>ステージ単独はBrowser Sourceを切断して計測します。接続後はBrowser Sourceか両方を選びます。
          ステージの動きのオンとオフを比較し、OBSのカスタムFPS（オフ・30・60）も記録してください。</p>
      </>}
    </DiagnosticDetail>
    <DiagnosticDetail title="接続情報" hint={tracking ? "iFacialMocap" : "Channel"} icon={Wifi}>
      {tracking && <DiagnosticRows rows={[
        ["現在の受信速度", measure(inputStatus?.estimatedFps, "fps")], ["受信数", inputStatus?.packetCount],
        ["計測中の受信数", report?.input.inputPacketCount]
      ]}/>}
      {children}
      {browserSourceStatus && <BrowserDetails status={browserSourceStatus} showFrames={!disabled}/>}
      {disabled && <p>{disabledReason}</p>}
    </DiagnosticDetail>
    <DiagnosticDetail title="モデル情報" hint={modelLabel} icon={Layers}>
      {disabled ? <p>{modelName}　{disabledReason}</p> :
        <ModelDetails name={modelName} metadata={metadata} stage={stageState}/>}
    </DiagnosticDetail>
    {preview && <DiagnosticDetail title="結果プレビュー" hint={targets[resultTarget]} icon={FileText}>
      <pre>{preview}</pre>
    </DiagnosticDetail>}
  </SettingsPage>;
}

function missing(result: PerformanceDiagnosticsTargetReport | undefined, disabled: boolean) {
  if (disabled) return "対象外";
  return result && result.availability !== "available" ? availability[result.availability] : undefined;
}

function Fps({ label, value, unavailable }: {
  label: string; value: number | null | undefined; unavailable: string | undefined;
}) {
  return <div><dt>{label}</dt><dd>{value == null ? <span>{unavailable ?? "未測定"}</span> :
    <><strong>{value.toFixed(1)}</strong> fps</>}</dd></div>;
}

function Timing({ label, result }: { label: string; result: PerformanceDiagnosticsTargetReport }) {
  const rows = [
    ["フレーム全体", result.scheduledFrameDurationMs], ["描画", result.renderDurationMs],
    ["入力の評価", result.liveRenderInputEvaluationDurationMs], ["rAF間隔", result.rafDeltaMs],
    ["ブラウザのrAF間隔", result.browserRafProbeDeltaMs]
  ] as const;
  return <>
    <h3>{label}　{availability[result.availability]}</h3>
    <DiagnosticRows rows={[
      ["受信したフレーム", measure(result.liveFrameMessageFps, "fps")],
      ["ステージの動き", result.stageMotionEnabled === null ? null : result.stageMotionEnabled ? "オン" : "オフ"],
      ["ブラウザ接続数", result.browserSourceClientCount]
    ]} />
    <table><thead><tr><th>処理</th><th>標本数</th><th>中央値</th><th>95%点</th><th>最大</th></tr></thead>
      <tbody>{rows.map(([name, summary]) => <tr key={name}><th>{name}</th>
        <td>{summary.sampleCount}</td><td>{measure(summary.p50)}</td>
        <td>{measure(summary.p95)}</td><td>{measure(summary.max)}</td></tr>)}</tbody>
    </table>
  </>;
}
