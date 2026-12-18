import { useState } from "react";
import { Eye, Mic, Move, PersonStanding, ScanFace } from "lucide-react";
import type { RuntimePlayerDynamicsTuningStatus, RuntimePlayerDynamicsTuningParameterRef } from "../../preload/dynamics-tuning-bridge-contract";
import type { PhysiologySectionId, PhysiologyStatus } from "../../preload/physiology-bridge-contract";
import { PlayerSwitch } from "../control-window-components";
import { motionKey, MotionLoadFailure, MotionShell, MotionWaiting, Part, Reset, Slider, Warnings, useMotionSave, useMotionStatus, type PanelProps } from "./motion-controls";

const fields = [
  ["outputScale", "揺れの強さ", .1, 3, .05],
  ["lengthScale", "長さ", .1, 3, .05],
  ["limit", "揺れ幅の上限", 0, 2, .05],
  ["damping", "減衰", 0, 60, .1],
  ["gravityScale", "重力", 0, 10, .05]
] as const;

function refs(items: readonly RuntimePlayerDynamicsTuningParameterRef[]) {
  return items.map(item => [item.displayName, item.parameterId, item.kind].filter(Boolean).join(" / ")).join("、") || "なし";
}

const dynamicsRevision = (status: RuntimePlayerDynamicsTuningStatus) => status.tuningRevision;

export function DynamicsPanel(props: PanelProps) {
  const { status, read } = useMotionStatus(window.runtimePlayer.dynamicsTuning, dynamicsRevision);
  if (!status?.runtimeExport) return <MotionWaiting {...props} status={status} read={read} />;
  if (status.profileStatus.kind === "load-warning") {
    return <MotionLoadFailure {...props} target="揺れもの" />;
  }
  return <DynamicsEditor key={motionKey(status.runtimeExport)} status={status} read={read} />;
}

export function DynamicsEditor({ status, read }: PanelProps & { status: RuntimePlayerDynamicsTuningStatus; read: () => void }) {
  const api = window.runtimePlayer.dynamicsTuning;
  const model = status.runtimeExport!;
  const [selected, choose] = useState("");
  const group = status.groups.find(g => g.groupId === selected) ?? status.groups[0];
  const { footer, send } = useMotionSave(status.profileStatus, () => api.retryProfileSave(model), read, group?.groupId ?? "");
  if (!group) return <MotionShell>
    <Warnings messages={status.profileStatus.warningMessages} />
    <div className="settings-row">このモデルには調整できる揺れものがありません。</div>
  </MotionShell>;
  const { groupId, effectiveValues: values, exportedValues: original } = group;
  return <MotionShell footer={footer}>
    <Part label="調整する部位" options={status.groups.map(g => ({ id: g.groupId, label: g.displayName || g.groupId }))}
      selected={groupId} choose={choose}>
      <PlayerSwitch label="この部位の揺れを有効にする" checked={values.enabled}
        onChange={enabled => void send(() => api.updateGroup({ groupId, enabled }, model))} />
    </Part>
    <Warnings messages={[...status.profileStatus.warningMessages, ...group.warningMessages]} />
    <div className="motion-ranges" key={groupId}>
      {fields.map(([field, label, min, max, step]) => <Slider key={field} label={label}
        disabled={!values.enabled} value={values[field]} min={Math.min(min, original[field])} max={Math.max(max, original[field])} step={step}
        onChange={value => void send(() => api.updateGroup({ groupId, [field]: value }, model))} />)}
    </div>
    <div className="motion-tools">
      <Reset label="この部位を初期値に戻す" disabled={!group.hasOverride}
        onClick={() => void send(() => api.resetGroup({ groupId }, model))} />
      <details><summary>入出力の詳細</summary>
        <p>部位　{group.displayName}（{groupId}）</p>
        <p>初期値　{fields.map(([field, name]) => name + " " + original[field]).join("、")}</p>
        <p>入力　{refs(group.inputSummary)}</p>
        <p>出力　{refs(group.outputSummary)}</p>
      </details>
    </div>
  </MotionShell>;
}

const toneGroups = {
  gaze: { label: "視線", icon: Eye, fields: [
    ["cameraFocus", "カメラ目線", "少なめ", "多め"],
    ["restlessness", "視線を移す頻度", "少なめ", "多め"],
    ["dwell", "視線を留める時間", "短く", "長く"]
  ] },
  blink: { label: "まばたき", icon: Eye, fields: [
    ["frequency", "まばたきの頻度", "少なめ", "多め"],
    ["calmness", "リズムの規則性", "不規則", "規則的"],
    ["crispness", "まぶたの開閉", "ゆっくり", "素早く"],
    ["quirk", "二度まばたき", "少なめ", "多め"]
  ] },
  head: { label: "頭", icon: ScanFace, fields: [
    ["sway", "頭の揺れ", "小さく", "大きく"],
    ["follow", "視線への追従", "弱く", "強く"]
  ] },
  posture: { label: "姿勢", icon: PersonStanding, fields: [
    ["drift", "体の揺れ", "小さく", "大きく"],
    ["restlessness", "座り直す頻度", "少なめ", "多め"]
  ] },
  stagePresence: { label: "ステージ上の移動", icon: Move, fields: [
    ["strength", "移動の強さ", "弱く", "強く"]
  ] },
  speech: { label: "口の動き", icon: Mic, fields: [
    ["articulation", "発音の明瞭さ", "なめらか", "くっきり"]
  ] }
} as const;

const physiologyRevision = (status: PhysiologyStatus) => status.revision;

export function PhysiologyPanel(props: PanelProps & { speech: boolean }) {
  const { status, read } = useMotionStatus(window.runtimePlayer.physiology, physiologyRevision);
  if (!status?.runtimeExport || !status.available) return <MotionWaiting {...props} status={status} read={read} />;
  if (status.profileStatus.kind === "load-warning") {
    return <MotionLoadFailure {...props} target="仕草と口の動き" />;
  }
  return <PhysiologyEditor key={motionKey(status.runtimeExport)} {...props} status={status} read={read} />;
}

export function PhysiologyEditor({ status, speech, read }: PanelProps & {
  status: PhysiologyStatus; speech: boolean; read: () => void;
}) {
  const model = status.runtimeExport!;
  const api = window.runtimePlayer.physiology;
  const [selected, choose] = useState<string>(speech ? "speech" : "gaze");
  const sections = status.sections.filter(s => (s.section === "speech") === speech);
  const current = sections.find(s => s.section === selected) ?? sections[0];
  const { footer, send } = useMotionSave(status.profileStatus, () => api.retryProfileSave(model), read, current?.section ?? "");
  if (!current) return <MotionShell>このモデルには調整できる項目がありません。</MotionShell>;
  const section: PhysiologySectionId = current.section;
  const { icon: Icon, fields: sliders, label } = toneGroups[section];
  return <MotionShell footer={footer} reset={
    <Reset label={label + "の設定を初期値に戻す"} disabled={!current.hasOverride}
      onClick={() => void send(() => api.resetSection({ section }, model))} />
  }>
    <div className="motion-physiology">
      {!speech && <Part label="調整する仕草" selected={section} choose={choose} icon={<Icon size={21} aria-hidden="true" />}
        options={sections.map(s => ({ id: s.section, label: toneGroups[s.section].label }))} />}
      <Warnings messages={status.profileStatus.warningMessages} />
      {section === "stagePresence" && <div className="settings-row">
        姿勢に合わせてステージ上を移動
        <PlayerSwitch label="姿勢に合わせてステージ上を移動" checked={!!current.stagePresenceEnabled}
          onChange={enabled => void send(() => api.setStagePresenceEnabled({ enabled }, model))} />
      </div>}
      {sliders.map(([field, name, left, right]) => <Slider key={section + field} label={name}
        value={current.tones[field] ?? 0} ends={[left, right]}
        onChange={tone => void send(() => api.updateTone({ section, field, tone }, model))} />)}
      {section === "posture" && <p className="settings-note">座り直すまで数分かかることがあります。</p>}
    </div>
  </MotionShell>;
}
