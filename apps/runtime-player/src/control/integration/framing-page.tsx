import { Camera, Copy, FolderOpen, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import type { RuntimePlayerStageStateSnapshot } from "../../preload/runtime-player-bridge-contract";
import type { StageFrame } from "../../shared/stage-frame";
import { PlayerButton, PlayerSwitch, SaveStatus, SettingsPage } from "../control-window-components";
import { sameFrame, StageFrameControls } from "../outputs/stage-frame-controls";
import { notificationText, type PlayerSurfaceProps } from "../player-ui";
import { characterDisplay } from "../selection/character-display";
import { useRevisionStatus } from "./revision-status";
import { useDiagnosticSource } from "./diagnostics-data";
import "./settings.css";

// A settings renderer lives for one Stage. Retain an unapplied edit across
// page changes, never across closing this window or opening another Stage.
let draft: StageFrame | null = null;

function actionError(message: string) {
  if (message === "Stage Window is not available.") return "ステージを再表示してから操作してください。";
  if (message === "Capture PNG needs a loaded model.") return "PNG撮影には読み込み済みの2Dモデルが必要です。";
  if (message.startsWith("Stage PNG capture failed:")) return "PNGを保存できませんでした。ステージの描画と保存先を確認してください。";
  if (message.startsWith("Capture folder could not be opened:")) return "保存先のフォルダーを開けませんでした。アクセス権を確認してください。";
  return notificationText(message);
}

export function FramingPage({ capabilities, selection, notify, showStage }: PlayerSurfaceProps) {
  const { stageView: api, outputs, stagePngCapture: png, runtimeExport } = window.runtimePlayer;
  const stage = useDiagnosticSource(true, api.getState, api.onStateChanged);
  const loaded = useDiagnosticSource(true, runtimeExport.getStatus, runtimeExport.onStatusChanged);
  const output = useRevisionStatus(outputs);
  const [edit, setEdit] = useState(draft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const state = stage.value;
  const model = selection?.status;
  const display = characterDisplay(selection, capabilities.tracking, true);
  const threeD = model?.displayedKind === "3d";
  const ready = (threeD || (model?.displayedKind === "2d" && loaded.value?.status === "loaded"))
    && !model?.loading && !selection?.pending;
  const save = state?.persistence;
  const view = state?.stageView.transform;
  const actual = output.value?.frame;
  const dirty = !!(edit && actual && !sameFrame(edit, actual));
  useEffect(() => {
    if (actual && edit && sameFrame(edit, actual)) {
      draft = null;
      setEdit(null);
    }
  }, [actual, edit]);

  async function invoke(action: () => Promise<{ result: string; message: string; fileName?: string | null }>, success: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await action();
      if (result.result === "ok") notify(result.fileName ? success + "　" + result.fileName : success, "success");
      else setError(actionError(result.message));
    } catch {
      setError("操作を完了できませんでした。ステージの状態を確認し、もう一度お試しください。");
    } finally { setBusy(false); }
  }

  async function retryWindowSave() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.retryWindowSave();
    } catch {
      setError("ウィンドウの設定を保存できませんでした。もう一度お試しください。");
    } finally { setBusy(false); }
  }

  const footer = stage.failed || output.failed
    ? <SaveStatus state="read-error" onRetry={() => { stage.retry(); void output.request(); }} />
    : display.problem === "復元失敗" ? <SaveStatus state="read-error" message="ステージ設定"
      onRetry={() => void display.retry?.()} />
    : save?.status === "save-failed" ? <SaveStatus state={save.readFailed ? "read-error" : "save-error"}
      message="ウィンドウの設定" onRetry={() => void retryWindowSave()} />
    : display.problem ? <SaveStatus state={display.problem === "設定が未保存" ? "save-error" :
      display.problem === "一覧の取得失敗" ? "read-error" : "apply-error"}
      message={display.problem === "設定が未保存" ? "姿と構図" : display.problem}
      onRetry={() => void display.retry?.()} />
    : output.value?.frameError ? <SaveStatus state="dirty" message="配信枠の設定を確認してください" />
    : !save || !actual ? <span>設定を確認中…</span>
    : save.status === "saving" || output.pending || display.busy ? <SaveStatus state="saving" />
    : save.warningMessages.length ? <SaveStatus state="dirty" message="ウィンドウの設定を確認してください" />
    : <SaveStatus state={dirty ? "dirty" : "saved"}/>;

  return <SettingsPage title="構図・配信枠" className="integration-page" footer={footer}>
    <section className="settings-section">
      <h2>構図 <small>このモデルのみ</small></h2>
      <div className="settings-row framing-model">
        <div>位置と大きさ
          <p className="settings-note">{!ready ? model?.loading ? "モデルを読み込み中…" : "モデルを選択してください" :
            "ステージでドラッグ・ホイール操作"}</p>
          {view && ready && <p className="settings-note">X {Math.round(view.pan.x)}　Y {Math.round(view.pan.y)}　倍率 {Math.round(view.zoomScale * 100)}%</p>}
        </div>
        <div className="integration-tools">
          <PlayerButton variant="ghost" disabled={!ready || busy || !state}
            onClick={() => void invoke(api.centerModel, "倍率を保って中央に戻しました")}>中央に戻す</PlayerButton>
          <PlayerButton disabled={!ready || busy || !state} onClick={() => void invoke(api.resetView, "位置と倍率を初期化しました")}>
            <RotateCcw size={18} aria-hidden="true"/>初期位置に戻す
          </PlayerButton>
        </div>
      </div>
      {threeD ? <div className="settings-note">
        3Dプレビューは{model.previewVisible ? "表示中" : "非表示"}です。閉じてもSpout2の出力は続きます。
        {!model.previewVisible && <PlayerButton onClick={showStage}>3Dプレビューを表示</PlayerButton>}
      </div> : state && <WindowDetails state={state} busy={busy} showStage={showStage}
        loaded={ready && loaded.value?.status === "loaded"} invoke={invoke} png={png}/>}
      {!threeD && loaded.failed && <PlayerButton onClick={loaded.retry}>撮影可否を再確認</PlayerButton>}
      {!!save?.warningMessages.length && save.status !== "saving" && <p className="integration-warning" role="alert">
        {save.readFailed ? "ウィンドウ設定を読み込めません。元のファイルを保護しています。修復してから再試行してください。" :
          save.status === "save-failed" ? "ウィンドウ設定を保存できません。保存先を確認して再試行してください。" :
          "一部のウィンドウ設定を復元できませんでした。詳しくは診断を確認してください。"}
      </p>}
      {error && <p role="alert" className="integration-warning">{error}</p>}
    </section>
    {output.value ? <StageFrameControls status={output.value} draft={edit} busy={output.pending} failed={output.failed}
      onEdit={next => { draft = next; setEdit(next); }}
      onApply={() => { if (edit) void output.request(() => outputs.setFrame(edit)); }}
      onReload={() => void output.request(outputs.retryFrame)}/>
      : <p role="status">配信枠を{output.failed ? "読み込めませんでした" : "確認中…"}</p>}
  </SettingsPage>;
}

export function WindowDetails({ state, busy, loaded, showStage, invoke, png }: {
  state: RuntimePlayerStageStateSnapshot;
  busy: boolean;
  loaded: boolean;
  showStage: () => void;
  invoke: (action: () => Promise<{ result: string; message: string }>, success: string) => Promise<void>;
  png: Window["runtimePlayer"]["stagePngCapture"];
}) {
  const { stageView: api } = window.runtimePlayer;
  const { capture, stageWindow, persistence } = state;
  const bounds = stageWindow.bounds;
  const closed = stageWindow.windowState === "destroyed";
  const toggles = [
    ["配置モード", capture.arrangeModeEnabled, api.setArrangeMode],
    ["クリック透過", capture.clickThroughEnabled, api.setClickThrough],
    ["常に最前面", capture.alwaysOnTopEnabled, api.setAlwaysOnTop]
  ] as const;
  return <details className="integration-details">
    <summary>ステージウィンドウとPNG撮影</summary>
    {closed && <PlayerButton onClick={showStage}>ステージを再表示</PlayerButton>}
    <p className="settings-note">透明背景　{bounds ? `X ${bounds.x}　Y ${bounds.y}　${bounds.width} × ${bounds.height}` : "ウィンドウなし"}
     　{closed ? "非表示" : ({ empty: "モデルなし", ready: "描画中", warning: "描画に警告あり",
        error: "描画失敗" })[state.stageView.renderStatus.status]}</p>
    <div className="settings-row"><span>{capture.windowTitle}</span>
      <PlayerButton disabled={busy || closed} onClick={() => void invoke(api.copyWindowTitle, "タイトルをコピーしました")}>
        <Copy size={16} aria-hidden="true"/>タイトルをコピー</PlayerButton>
    </div>
    {toggles.map(([label, enabled, set]) => <div className="settings-row" key={label}>
      {label}<PlayerSwitch label={label} disabled={busy || closed} checked={enabled}
        onChange={next => void invoke(() => set(next), label + "を変更しました")}/>
    </div>)}
    <p className="settings-note">配置モードとクリック透過は同時に使用できません。どちらもウィンドウを開き直すと解除されます。</p>
    <div className="settings-row">
      <span className="settings-note">{!loaded ? "撮影には2Dモデルが必要です" : "ウィンドウの実画素で透過PNGを保存"}</span>
      <div className="integration-tools">
        <PlayerButton disabled={busy || !loaded || closed} onClick={() => void invoke(png.capturePng, "PNGを保存しました")}>
          <Camera size={18} aria-hidden="true"/>PNGを撮影</PlayerButton>
        <PlayerButton disabled={busy} onClick={() => void invoke(png.openFolder, "保存先を開きました")}>
          <FolderOpen size={18} aria-hidden="true"/>保存先を開く</PlayerButton>
      </div>
    </div>
    <p className="settings-note">保存先　Pictures\Runtime Player</p>
    <p className="settings-note">ウィンドウ設定　{persistence.storageLabel}　更新 {persistence.updatedAtIso}</p>
  </details>;
}
