import { useMemo, useState } from "react";
import { PlayerButton, PlayerSwitch } from "../control-window-components";
import type { RuntimePlayerMappingSlotId, RuntimePlayerMappingStatus, RuntimePlayerMappingSlotUpdateRequest } from "../../preload/model-mapping-bridge-contract";
import type { RuntimePlayerStageMotionSettingsUpdate, RuntimePlayerStageStateSnapshot } from "../../preload/runtime-player-bridge-contract";
import type { RuntimePlayerInputProfileStatus } from "../../preload/input-profile-bridge-contract";
import { motionKey, MotionLoadFailure, MotionShell, MotionWaiting, Part, Reset, Slider, Warnings, useMotionSave, useMotionStatus, type PanelProps } from "./motion-controls";

const labels: Record<RuntimePlayerMappingSlotId, string> = {
  "head-horizontal": "顔の向き", "head-vertical": "顔の上下", "head-tilt": "顔の傾き",
  "eye-blink-left": "左目のまばたき", "eye-blink-right": "右目のまばたき", "eye-smile": "笑い目",
  "gaze-horizontal": "視線の左右", "gaze-vertical": "視線の上下",
  "mouth-open": "口の開き", "mouth-smile": "口角",
  "mouth-vowel-a": "母音「あ」", "mouth-vowel-i": "母音「い」", "mouth-vowel-u": "母音「う」",
  "mouth-vowel-e": "母音「え」", "mouth-vowel-o": "母音「お」",
  "body-x": "体の向き", "body-y": "体の前傾", "body-z": "体の傾き"
};
const stageOptions = [
  { id: "horizontal", label: "ステージの水平移動" },
  { id: "scale", label: "奥行きに応じた拡大・縮小" },
  { id: "response", label: "ステージの反応" }
];
const inputLabels = { idle: "受信停止中", listening: "受信待ち", receiving: "受信中", stale: "受信途絶", error: "受信失敗" };
type MappingProps = PanelProps & { body: boolean };

export function MappingPanel(props: MappingProps) {
  const { status, read } = useMotionStatus(window.runtimePlayer.modelMapping);
  if (!status?.runtimeExport) return <MotionWaiting {...props} status={status} read={read} />;
  if (status.profileStatus.kind === "load-warning") {
    return <MotionLoadFailure {...props} target="表情と体の動き" />;
  }
  return <MappingEditor key={motionKey(status.runtimeExport)} {...props} status={status} read={read} />;
}

export function MappingEditor({ body, openPage, status, read }: MappingProps & {
  status: RuntimePlayerMappingStatus; read: () => void;
}) {
  const { modelMapping: api, input, inputProfile } = window.runtimePlayer;
  const connection = useMotionStatus(input);
  const profile = useMotionStatus(inputProfile);
  const model = status.runtimeExport!;
  const [selected, choose] = useState("");
  const slots = status.slots.filter(s => (s.group === "body") === body);
  const options = slots.map(s => ({ id: s.slotId as string, label: labels[s.slotId] + (s.target ? "" : "（未割当）") }));
  if (body) options.push(...stageOptions);
  const id = selected || options[0]?.id || "";
  const { send, footer } = useMotionSave(status.profileStatus, () => api.retryProfileSave(model), read, id);
  const slot = slots.find(s => s.slotId === id);
  const picker = <Part label="調整する部位" options={options} selected={id} choose={choose}>
    {slot && <PlayerSwitch label="この部位を有効にする" checked={slot.enabled} disabled={!slot.target}
      onChange={enabled => void send(() => api.updateSlot({ slotId: slot.slotId, enabled }, model))} />}
  </Part>;
  const info = profile.status;
  const active = info?.activeProfile;
  const ready = <div className="motion-readiness">
    <div className="settings-note">
      {connection.status ? inputLabels[connection.status.connectionState] : connection.status === null ? "受信状態の取得失敗" : "受信状態を確認中"}
      {"　"}{active?.displayName ?? (info?.temporaryDefaultsActive ? "一時設定" : info === null ? "入力設定の取得失敗" : info ? "入力設定なし" : "入力設定を確認中")}
      {"　"}割当 {status.mappedSlotCount} / {status.slots.length}、有効 {status.enabledSlotCount}
    </div>
    <div className="motion-links">
      <PlayerButton variant="ghost" onClick={() => openPage?.("characters")}>モデルを選ぶ</PlayerButton>
      <PlayerButton variant="ghost" onClick={() => openPage?.("tracking")}>接続・校正を開く</PlayerButton>
      {(info === null || connection.status === null) && <PlayerButton onClick={() => {
        connection.read(); profile.read();
      }}>再取得</PlayerButton>}
    </div>
  </div>;
  if (!slot) return <StageFollow picker={picker} part={id} profile={info}
    calibrate={() => openPage?.("tracking")} />;
  const { slotId, target } = slot;
  const update = (patch: Omit<RuntimePlayerMappingSlotUpdateRequest, "slotId">) =>
    void send(() => api.updateSlot({ slotId, ...patch }, model));
  const disabled = !target || !slot.enabled;
  return <MotionShell footer={footer} reset={
    <Reset label="この部位を初期値に戻す" disabled={!target}
      onClick={() => void send(() => api.updateSlot({ slotId, reset: true }, model))} />}>
    {picker}
    <Warnings messages={[...status.profileStatus.warningMessages, ...slot.warningMessages]} />
    <div className="motion-assignment settings-note">
      {target ? <details><summary>割当先　{target.displayName}</summary>
        <p>{target.parameterId}　{target.projectPresetAlias}　範囲 {target.min} 〜 {target.max}（初期値 {target.default}）</p>
      </details> : "未割当です。このモデルに対応するパラメータがありません。"}
    </div>
    <div key={slotId}>
      {slotId === "body-z" ? <>
        <Flip label="頭の傾きを反転" checked={!!slot.bodyRotationInvert} disabled={!target}
          onChange={bodyRotationInvert => update({ bodyRotationInvert })} />
        <Slider label="頭の傾きの強さ" value={slot.bodyRotationStrength ?? 0} max={2} step={.05} disabled={disabled}
          onChange={bodyRotationStrength => update({ bodyRotationStrength })} />
        <Flip label="横移動を反転" checked={!!slot.bodyPositionInvert} disabled={!target}
          onChange={bodyPositionInvert => update({ bodyPositionInvert })} />
        <Slider label="横移動の強さ" value={slot.bodyPositionStrength ?? 0} max={2} step={.05} disabled={disabled}
          onChange={bodyPositionStrength => update({ bodyPositionStrength })} />
      </> : <>
        <Flip label={slotId.startsWith("eye-blink") ? "開閉を反転" : "この部位だけ反転"} checked={slot.invert}
          disabled={!target} onChange={invert => update({ invert })} />
        <Slider label="動きの強さ" value={slot.strength} max={2} step={.05} disabled={disabled}
          onChange={strength => update({ strength })} />
      </>}
      {body && <Slider label="体の遅れ" value={slot.smoothing ?? 0} max={.95} step={.05} disabled={disabled}
        onChange={smoothing => update({ smoothing })} />}
      {!body && status.vowelLipsyncSupported && <Flip label="母音に合わせて口を動かす" checked={status.vowelLipsyncEnabled}
        onChange={enabled => void send(() => api.setVowelLipsyncEnabled({ enabled }, model))} />}
    </div>
    {ready}
    <details className="motion-auto">
      <summary>すべての部位の割当</summary>
      <p className="settings-note">表情と体の個別設定をすべて初期化します。</p>
      <PlayerButton onClick={() => void send(() => api.resetToAutoMap(model))}>自動割当に戻す</PlayerButton>
    </details>
  </MotionShell>;
}

function Flip(props: Parameters<typeof PlayerSwitch>[0]) {
  return <div className="settings-row"><span>{props.label}</span><PlayerSwitch {...props} /></div>;
}

type StageProps = {
  picker: React.ReactNode; part: string; profile: RuntimePlayerInputProfileStatus | undefined | null; calibrate: () => void;
};

function StageFollow(props: StageProps) {
  const stage = window.runtimePlayer.stageView;
  const source = useMemo(() => ({ getStatus: stage.getState, onStatusChanged: stage.onStateChanged }), [stage]);
  const { status, read } = useMotionStatus(source);
  if (!status) return <MotionShell>{props.picker}
    {status === null ? <PlayerButton onClick={read}>ステージ設定を再取得</PlayerButton> : "設定を読み込んでいます…"}
  </MotionShell>;
  return <StageEditor {...props} status={status} read={read} />;
}

export function StageEditor({ picker, profile, calibrate, part, status, read }: StageProps & {
  status: Pick<RuntimePlayerStageStateSnapshot, "stageMotion" | "persistence">; read: () => void;
}) {
  const { settings } = status.stageMotion;
  const { horizontal, scale, enabled, deadZone, reaction } = settings;
  const save = window.runtimePlayer.stageView.updateStageMotionSettings;
  const { send, footer } = useMotionSave({ kind: status.persistence.status, readFailed: !!status.persistence.readFailed,
      warningMessages: status.persistence.warningMessages },
    async () => {
      const snapshot = await window.runtimePlayer.stageView.retryWindowSave();
      return { result: snapshot.persistence.status === "save-failed" ? "save-failed" : "ok" };
    }, read, part);
  const update = (patch: RuntimePlayerStageMotionSettingsUpdate) => void send(() => save(patch));
  const calibrated = profile?.activeProfile?.calibrationSections.some(s => s.key ===
    (part === "scale" ? "head-position-near-far" : "head-position-left-right") && s.status === "ready");
  return <MotionShell footer={footer}>
    {picker}
    {status.persistence.warningMessages.length > 0 && <Warnings messages={[status.persistence.readFailed
      ? "ウィンドウ設定を読み込めません。元のファイルを保護しています。修復してから再試行してください。"
      : status.persistence.status === "save-failed" ? "ウィンドウ設定を保存できません。保存先を確認して再試行してください。"
      : "一部のウィンドウ設定を復元できませんでした。詳しくは診断を確認してください。"]} />}
    <Flip label="頭の位置にステージを追従させる" checked={enabled} onChange={value => update({ enabled: value })} />
    <div key={part}>
      {part === "horizontal" ? <>
        <Slider label="横移動の強さ" unit=" px" value={horizontal.strengthPx} max={300} step={5}
          onChange={strengthPx => update({ horizontal: { strengthPx } })} />
        <Slider label="横移動の上限" unit=" px" value={horizontal.limitPx} max={500} step={5}
          onChange={limitPx => update({ horizontal: { limitPx } })} />
        <Flip label="水平移動を反転" checked={horizontal.invert} onChange={invert => update({ horizontal: { invert } })} />
      </> : part === "scale" ? <>
        <Slider label="拡大・縮小の強さ" unit="%" value={Math.round(scale.strength * 100)} max={30} step={1}
          onChange={value => update({ scale: { strength: value / 100 } })} />
        <Slider label="拡大・縮小の上限" unit="%" value={Math.round(scale.limit * 100)} max={50} step={1}
          onChange={value => update({ scale: { limit: value / 100 } })} />
        <Flip label="奥行きの反応を反転" checked={scale.invert} onChange={invert => update({ scale: { invert } })} />
      </> : <>
        <Slider label="不感帯" value={deadZone} max={.2} onChange={value => update({ deadZone: value })} />
        <Slider label="反応の速さ" value={reaction} max={20} step={.5} onChange={value => update({ reaction: value })} />
      </>}
    </div>
    {part !== "response" && <div className="settings-row">
      <span>{part === "scale" ? "奥行き" : "左右"}の校正　{calibrated ? "完了" : profile ? "未設定" : "確認できません"}</span>
      <PlayerButton onClick={calibrate}>トラッキングで校正</PlayerButton>
    </div>}
  </MotionShell>;
}
