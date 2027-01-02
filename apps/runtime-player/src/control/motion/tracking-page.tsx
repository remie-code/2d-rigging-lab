import { useEffect, useRef, useState } from "react";
import { Check, SlidersHorizontal } from "lucide-react";
import type { InputPreferences } from "../../preload/input-preferences-bridge-contract";
import { PlayerButton, PlayerStatus, PlayerSwitch, SaveStatus, SettingsPage } from "../control-window-components";
import type { PlayerSurfaceProps } from "../player-ui";
import { Calibration, threeDNote, type RunProfile } from "./tracking-calibration";
import { ConnectionSettings, TrackingDialog } from "./tracking-dialog";
import { hasCalibrationFrame } from "./tracking-status";
import { useTracking } from "./tracking-strip";
import { HandTrackingSettings } from "./hand-tracking-settings";
import "./tracking-page.css";

export function TrackingPage(props: PlayerSurfaceProps) {
  return props.capabilities.tracking ? <TrackingSettings {...props}/> : null;
}

function TrackingSettings(props: PlayerSurfaceProps) {
  const { input, profile, preferences, hand, pending, loading, receivingBusy, starting, connection,
    front, calibrating, receive, calibrate, refresh } = useTracking(props);
  const api = window.runtimePlayer;
  const [dialog, setDialog] = useState<"connection" | "calibration" | null>(null);
  const [saving, setSaving] = useState(false);
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState("");
  const [preferenceError, setPreferenceError] = useState(false);
  const failedPatch = useRef<{ revision: number; patch: Partial<InputPreferences> } | undefined>(undefined);
  const mounted = useRef(false);
  const three = profile?.threeDCalibration;
  const active = profile?.activeProfile;
  const saved = preferences?.preferences;
  const is3D = !!three || props.selection?.status.displayedKind === "3d";
  const invalidProfile = profile?.storage.state === "read-failed" || !!profile?.storage.warningMessages.length;
  const adjusted = active?.rangeStatus === "calibrated";
  const incomplete = adjusted && active.calibrationSections.some(section => section.status === "missing");
  const locked = !saved || preferences.saveState === "read-error" || saving || preferenceError;
  const busy = working || calibrating || three?.phase === "calibrating";
  const profileBusy = busy || (!is3D && !!profile?.calibration);
  const close = () => { setDialog(null); };
  const selection = props.selection;
  const switching = selection?.pending || selection?.status.loading;
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (is3D || switching) setDialog(current => current === "calibration" ? null : current);
  }, [is3D, switching]);

  async function change(patch?: Partial<InputPreferences>) {
    if (saving) return;
    setSaving(true);
    setPreferenceError(false);
    const update = patch ?? (failedPatch.current?.revision === preferences?.revision ? failedPatch.current?.patch : undefined);
    failedPatch.current = undefined;
    try {
      if (update) await api.inputPreferences.update(update);
      else if (preferences?.saveState === "save-error") await api.inputPreferences.retrySave();
      else if (preferences?.saveState === "read-error") await api.inputPreferences.reload();
      if (mounted.current) {
        if (update?.receivePort !== undefined) close();
        await refresh.current();
      }
    } catch {
      if (mounted.current) {
        if (update && preferences) failedPatch.current = { revision: preferences.revision, patch: update };
        setPreferenceError(true);
      }
    } finally {
      if (mounted.current) setSaving(false);
    }
  }

  const run: RunProfile = async (task, error, dismiss) => {
    if (busy) return;
    setWorking(true);
    setFailure("");
    try {
      const result = await task();
      if (!mounted.current || result.superseded) return;
      if (result.result !== "ok") {
        if (!result.status.calibration?.currentPrompt?.rejection) setFailure(error);
      }
      else if (dismiss) close();
    } catch {
      if (mounted.current) setFailure(error);
    } finally {
      if (mounted.current) {
        await refresh.current();
        if (mounted.current) setWorking(false);
      }
    }
  };

  const saveState = preferenceError && failedPatch.current ? "apply-error" : preferenceError || preferences === null ? "read-error"
    : saving || !preferences ? "saving" : preferences.saveState;
  const message = saveState === "apply-error" ? "入力設定の変更を確認できません。"
    : preferenceError ? "設定を確認できません。再取得してください。"
    : preferences?.errorMessage;
  const profileStatus = working || calibrating || three?.phase === "calibrating"
    ? <span role="status">キャリブレーションを反映中…</span>
    : failure ? <SaveStatus state="apply-error" message={failure}/>
    : invalidProfile || profile === null ? <SaveStatus state="read-error" message="プロファイル"/>
    : profile?.calibration && !is3D ? <SaveStatus state="dirty" message="調整中の内容は未保存です"/>
    : null;

  return <SettingsPage title="トラッキング" className="tracking-page"
    actions={<>
      <span role="status"><PlayerStatus tone={loading ? "neutral" : connection.tone}>{loading ? "確認中" : connection.label}</PlayerStatus></span>
      {!loading && connection.detail && <span className="settings-note">{connection.detail}</span>}
    </>}
    footer={<>
      {profileStatus}
      {(!profileStatus || saveState !== "saved") && <SaveStatus state={saveState}
        {...(message ? { message } : {})} onRetry={() => void change()}/>}
    </>}>
    <section className="settings-section">
      <h2>入力</h2>
      <div className="settings-row">
        <span>入力元</span>
        <div className="tracking-actions">
          <span>iFacialMocap</span>
          <PlayerButton aria-label="接続設定" title="接続設定" disabled={!saved} onClick={() => setDialog("connection")}><SlidersHorizontal aria-hidden size={17}/></PlayerButton>
          <PlayerButton data-testid="tracking-receive" disabled={receivingBusy || loading || (saving && !starting && connection.action === "start")} onClick={receive}>
            {starting ? "停止" : pending === "stop" ? "停止中" : pending || loading ? "確認中" : connection.button}
          </PlayerButton>
        </div>
      </div>
      <div className="settings-row">
        <span>起動時に自動接続</span>
        <PlayerSwitch label="起動時に自動接続" checked={!!saved?.autoReceive} disabled={locked} onChange={autoReceive => void change({ autoReceive })}/>
      </div>
    </section>
    {selection?.status.displayedKind === "3d" && !switching && <HandTrackingSettings
      key={selection.status.displayedModelId} status={hand} mirror={!!saved?.motionMirror}
      refresh={() => refresh.current()}/>}
    <section className="settings-section">
      <h2>キャリブレーション</h2>
      <div className="settings-row">
        <label htmlFor="tracking-profile">プロファイル</label>
        <select id="tracking-profile" title={profile?.temporaryDefaultsActive ? "一時既定" : active?.displayName}
          value={profile?.temporaryDefaultsActive ? "temporary" : active ? "saved:" + active.profileId : ""}
          disabled={!profile || profileBusy || !!switching}
          onChange={event => {
            const value = event.target.value;
            run(value === "temporary" ? api.inputProfile.useTemporaryDefaults :
              () => api.inputProfile.setActiveProfile({ profileId: value.slice(6) }), "プロファイルを変更できませんでした。");
          }}>
          <option disabled value="">{profile === undefined ? "確認中" : profile === null ? "取得失敗" : "未選択"}</option>
          {profile?.profiles.map(item => <option key={item.profileId} value={"saved:" + item.profileId} disabled={invalidProfile}>
            {item.displayName}
          </option>)}
          <option value="temporary">一時既定（今回のみ）</option>
        </select>
      </div>
      {(invalidProfile || profile === null) && <div className="settings-row">
        <span role="alert">プロファイルを読み込めません。既存のファイルは保護されています。</span>
        <PlayerButton onClick={() => void refresh.current()}>再読込</PlayerButton>
      </div>}
      {is3D ? <div className="settings-row">
        <span>3Dの正面</span>
        <span className="settings-note">{three ? threeDNote(three) : "入力先を確認中"}</span>
      </div> : <div className="settings-row">
        <span>目・口・頭の動き</span>
        <div className="tracking-actions">
          <span className="tracking-readiness">
            {adjusted && !incomplete && <Check size={18} aria-hidden/>}
            {profile?.calibration ? profile.calibration.completedPromptCount + " / " + profile.calibration.totalPromptCount :
              incomplete ? "一部未調整" : adjusted ? "調整済み" : "未調整"}
          </span>
          <PlayerButton disabled={!profile || busy || invalidProfile || !!switching}
            onClick={() => { setFailure(""); setDialog("calibration"); }}>{profile?.calibration ? "調整を続ける" : "調整する"}</PlayerButton>
        </div>
      </div>}
      <div className="settings-row">
        <span className="settings-note" id="tracking-front-note">{loading || profile === undefined ? "入力を確認中" : front.first + " ・ " + front.second}</span>
        <PlayerButton aria-describedby="tracking-front-note" disabled={loading || !!pending || busy || front.disabled}
          onClick={calibrate}>{calibrating || three?.phase === "calibrating" ? "正面を確認中" : three?.phase === "failed" ? "正面合わせを再試行" : "正面に合わせる"}</PlayerButton>
      </div>
    </section>
    <section className="settings-section">
      <h2>{is3D ? "動きの設定" : "動きの向き"}</h2>
      {selection?.status.displayedKind === "3d" && !switching && <div className="settings-row">
        <span>立ち姿を連動<span className="settings-note">対応する3Dモデルで、体を左右に寄せた後も重心を保ちます。</span></span>
        <PlayerSwitch label="立ち姿を連動" checked={saved?.trackedStance ?? true} disabled={locked}
          onChange={trackedStance => void change({ trackedStance })}/>
      </div>}
      <div className="settings-row">
        <span>動きを左右反転<span className="settings-note">2D・3D 共通</span></span>
        <PlayerSwitch label="動きを左右反転" checked={!!saved?.motionMirror} disabled={locked} onChange={motionMirror => void change({ motionMirror })}/>
      </div>
    </section>
    {dialog === "connection" && saved && <TrackingDialog title="接続設定" close={close}>
      <ConnectionSettings input={input} saved={saved} disabled={locked || !!pending} apply={change}/>
      {preferenceError && <SaveStatus state={saveState} onRetry={() => void change()}/>}
    </TrackingDialog>}
    {dialog === "calibration" && !is3D && profile && <TrackingDialog title="目・口・頭の調整" close={close}>
      <Calibration profile={profile} run={run} busy={busy} tracked={hasCalibrationFrame(input)}/>
      {failure && <p role="alert">{failure}</p>}
    </TrackingDialog>}
  </SettingsPage>;
}
