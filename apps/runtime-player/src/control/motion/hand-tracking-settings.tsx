import { useCallback, useEffect, useState } from "react";
import type {
  HandCamera, HandPreview, HandPreviewSide, HandTrackingPreferences, HandTrackingStatus
} from "../../preload/hand-tracking-bridge-contract";
import { PlayerButton, PlayerSwitch, SaveStatus } from "../control-window-components";
import { TrackingDialog } from "./tracking-dialog";

function Skeleton({ side, color }: { side: HandPreviewSide; color: string }) {
  function edges(points: HandPreviewSide["arm"], fingers: boolean) {
    return points.map((point, i) => {
      const parent = points[fingers && i % 4 === 1 ? 0 : i - 1];
      return point && parent && <line key={i} x1={parent.x} y1={parent.y} x2={point.x} y2={point.y}
        vectorEffect="non-scaling-stroke"/>;
    });
  }
  return <g stroke={color} strokeWidth={2} strokeLinecap="round">
    {edges(side.arm, false)}
    {edges(side.hand, true)}
  </g>;
}

function HandPreviewDialog({ mirror, close }: { mirror: boolean; close: () => void }) {
  const [frame, setFrame] = useState<HandPreview>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const api = window.runtimePlayer.handTracking;
    if (document.hidden) { close(); return; }
    let active = true;
    let expiry: number | undefined;
    const remove = api.onPreview(value => {
      if (!active || document.hidden) return;
      setFrame(value);
      window.clearTimeout(expiry);
      expiry = window.setTimeout(() => setFrame(undefined), 1500);
    });
    const stop = () => {
      if (!active) return;
      active = false;
      window.clearTimeout(expiry);
      remove();
      void api.setPreview(false).catch(() => {});
    };
    const hide = () => {
      stop();
      close();
    };
    const visibility = () => { if (document.hidden) hide(); };
    window.addEventListener("pagehide", hide);
    document.addEventListener("visibilitychange", visibility);
    void api.setPreview(true).catch(() => {
      if (active) { stop(); setFailed(true); }
    });
    return () => {
      window.removeEventListener("pagehide", hide);
      document.removeEventListener("visibilitychange", visibility);
      stop();
    };
  }, [close]);

  return <TrackingDialog title="手のプレビュー" close={close}>
    <p className="settings-note">実写と骨格はこの画面だけに表示されます。配信出力には含まれません。</p>
    {failed ? <p role="alert">プレビューを開始できませんでした。</p>
      : !frame ? <p role="status">映像を待っています…</p>
      : <div className="hand-preview" data-mirror={mirror}>
          <img alt="カメラ映像" draggable={false} src={"data:image/jpeg;base64," + frame.preview}/>
          <svg aria-label="腕と手の骨格" viewBox={"0 0 " + frame.width + " " + frame.height} preserveAspectRatio="none">
            <Skeleton side={frame.left} color="#60ffce"/>
            <Skeleton side={frame.right} color="#ffcc65"/>
          </svg>
        </div>}
  </TrackingDialog>;
}

export function HandTrackingSettings({ status, mirror, refresh }: {
  status: HandTrackingStatus | null | undefined;
  mirror: boolean;
  refresh: () => Promise<void>;
}) {
  const api = window.runtimePlayer.handTracking;
  const [cameras, setCameras] = useState<readonly HandCamera[] | null>();
  const [request, setRequest] = useState(0);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [preview, setPreview] = useState(false);
  const close = useCallback(() => setPreview(false), []);
  const cameraId = status?.preferences.cameraId;
  const enabled = !!status?.preferences.enabled;
  const locked = !status || saving || status.saveState === "saving" || status.saveState === "read-error";
  const canPreview = enabled && status?.connected && status.state === "running";

  useEffect(() => {
    let active = true;
    setCameras(undefined);
    void api.listCameras().then(
      list => { if (active) setCameras(list); },
      () => { if (active) setCameras(null); }
    );
    return () => { active = false; };
  }, [api, request]);
  useEffect(() => { close(); }, [close, cameraId, canPreview]);

  async function change(patch: Partial<HandTrackingPreferences>) {
    if (locked) return;
    setSaving(true);
    setFailed(false);
    try { await api.update(patch); }
    catch { setFailed(true); }
    finally { await refresh(); setSaving(false); }
  }

  return <section className="settings-section">
    <h2>手のトラッキング（3D）</h2>
    <div className="settings-row">
      <span>手の動きを反映<span className="settings-note">顔の入力と一緒に開始・停止します。</span></span>
      <PlayerSwitch label="手の動きを反映" checked={enabled} disabled={locked}
        onChange={value => void change({ enabled: value })}/>
    </div>
    <div className="settings-row">
      <label htmlFor="hand-camera">カメラ</label>
      <div className="tracking-actions hand-cameras">
        <select id="hand-camera" value={cameraId ?? ""} disabled={locked || !cameras?.length}
          onChange={event => void change({ cameraId: event.target.value })}>
          <option disabled value="">{cameras === undefined ? "確認中" : !cameras?.length ? "カメラなし" : "選択してください"}</option>
          {cameraId && !cameras?.some(camera => camera.id === cameraId) &&
            <option disabled value={cameraId}>{cameras === undefined ? "確認中" : "選択したカメラが見つかりません"}</option>}
          {cameras?.map(camera => <option key={camera.id} value={camera.id}>{camera.name}</option>)}
        </select>
        <PlayerButton disabled={cameras === undefined} onClick={() => setRequest(value => value + 1)}>一覧を更新</PlayerButton>
      </div>
    </div>
    <div className="settings-row">
      <span role="status" className="settings-note">{status?.message || (status === null ? "手の設定を取得できません" : "確認中")}</span>
      <PlayerButton disabled={!canPreview} onClick={() => setPreview(true)}>プレビューを表示</PlayerButton>
    </div>
    {cameras === null && <p role="alert">カメラ一覧を取得できません。機器を確認して一覧を更新してください。</p>}
    {failed && <p role="alert">手の設定を変更できませんでした。</p>}
    {status && status.saveState !== "saved" && <SaveStatus state={status.saveState} message="手の設定"
      {...(status.saveState === "save-error" ? { onRetry: () => void change(status.preferences) } : {})}/>}
    {preview && canPreview && <HandPreviewDialog mirror={mirror} close={close}/>}
  </section>;
}
