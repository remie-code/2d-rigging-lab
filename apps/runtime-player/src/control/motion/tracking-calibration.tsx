import { useState } from "react";
import type {
  RuntimePlayerInputCalibrationPromptKey,
  RuntimePlayerInputCalibrationSectionKey,
  RuntimePlayerInputCalibrationSnapshot,
  RuntimePlayerInputProfileActionResult,
  RuntimePlayerInputProfileStatus,
  RuntimePlayerThreeDCalibrationStatus
} from "../../preload/input-profile-bridge-contract";
import { PlayerButton } from "../control-window-components";

const prompts: Record<RuntimePlayerInputCalibrationPromptKey, string> = {
  "look-forward": "まっすぐ正面を向く",
  "face-left": "顔を左に向ける", "face-right": "顔を右に向ける",
  "look-up": "上を向く", "look-down": "下を向く",
  "tilt-left": "首を左に傾ける", "tilt-right": "首を右に傾ける",
  "eyes-left": "目だけ左を見る", "eyes-right": "目だけ右を見る",
  "eyes-up": "目だけ上を見る", "eyes-down": "目だけ下を見る",
  blink: "両目を閉じる", "open-mouth": "口を開ける", smile: "笑顔を作る",
  "head-position-left": "頭を左に移動する", "head-position-right": "頭を右に移動する",
  "head-position-near": "カメラに近づく", "head-position-far": "カメラから離れる",
  "vowel-neutral": "口元の力を抜く", "vowel-a": "「あ」の口を作る", "vowel-i": "「い」の口を作る",
  "vowel-u": "「う」の口を作る", "vowel-e": "「え」の口を作る", "vowel-o": "「お」の口を作る"
};

const sections: Record<RuntimePlayerInputCalibrationSectionKey, string> = {
  "head-rotation": "顔の向き", "eyes-mouth": "目と口", "head-position-left-right": "頭の位置（左右）",
  "head-position-near-far": "頭の位置（前後）", vowels: "母音"
};

export function threeDNote(three: RuntimePlayerThreeDCalibrationStatus): string {
  const storage = three.profileId === null ? "今回のみ" : "プロファイルに保存";
  if (three.phase === "read-failed") return "既存の正面を保護しています。別のプロファイルか一時既定を選んでください。";
  if (three.phase === "failed") return three.valid ? "前の正面を維持しています。静止して再試行してください。" : "静止して再試行してください。";
  if (three.phase === "loading") return "3Dの正面を確認中";
  if (three.phase === "calibrating") return "正面を向いて静止してください ・ " + storage;
  return (three.valid ? "調整済み ・ " : "未調整 ・ ") + storage;
}

export type RunProfile = (
  task: () => Promise<RuntimePlayerInputProfileActionResult>, error: string, close?: boolean
) => void;

type Actions = { busy: boolean; tracked: boolean; run: RunProfile };

export function Calibration({ profile, ...actions }: Actions & { profile: RuntimePlayerInputProfileStatus }) {
  if (profile.calibration) return <Capture key={profile.calibration.sessionId} session={profile.calibration} {...actions}/>;
  const { busy, run } = actions;
  const api = window.runtimePlayer.inputProfile;
  const profileId = profile.activeProfileId ?? null;
  const saved = profile.profileMode === "saved" && !profile.temporaryDefaultsActive;
  const items = profile.activeProfile?.calibrationSections ?? [];
  const horizontal = items.some(item => item.key === "head-position-left-right" && item.status === "ready");
  const missing = items.some(item => item.status === "missing");
  const failed = "調整を開始できませんでした。プロファイルを確認してください。";
  return <>
    <p className="settings-note">全項目を調整すると、新しいプロファイルを作成します。保存済みの頭の位置は左右、前後の順に個別に調整できます。</p>
    <div className="tracking-actions">
      <PlayerButton disabled={busy} variant="primary" onClick={() => run(() => api.startCalibration({ mode: "full", profileId }), failed)}>全項目を調整</PlayerButton>
      <PlayerButton disabled={busy || (saved && !missing)} onClick={() => run(() => api.startCalibration({ mode: "missing-only", profileId }), failed)}>不足分のみ調整</PlayerButton>
    </div>
    {saved && items.map(({ key, status }) => <div key={key} className="settings-row">
      <span>{sections[key]}</span>
      <div className="tracking-actions">
        <span className="settings-note">{status === "ready" ? "調整済み" : "未調整"}</span>
        {(key === "head-position-left-right" || key === "head-position-near-far") &&
          <PlayerButton disabled={busy || (key === "head-position-near-far" && !horizontal)}
            aria-label={sections[key] + (status === "ready" ? "を再調整" : "を調整")}
            onClick={() => run(() => api.startCalibration({ mode: "section", section: key, profileId }), failed)}>
            {status === "ready" ? "再調整" : "調整"}
          </PlayerButton>}
      </div>
    </div>)}
  </>;
}

// A settings page may be unmounted while a session continues in main.
// Keep only this window's latest draft and never write it to the profile before Save.
let draft: { sessionId: string; name: string } | undefined;

function Capture({ session, tracked, run, busy }: Actions & { session: RuntimePlayerInputCalibrationSnapshot }) {
  const { sessionId } = session;
  const [name, setName] = useState(draft?.sessionId === sessionId ? draft.name : session.displayName);
  const prompt = session.currentPrompt;
  const api = window.runtimePlayer.inputProfile;
  return <>
    <label className="settings-row">プロファイル名
      <input maxLength={80} readOnly={!!session.targetProfileId} value={name}
        onChange={event => { draft = { sessionId, name: event.target.value }; setName(draft.name); }}/>
    </label>
    <div role="status">
      <p>{session.completedPromptCount} / {session.totalPromptCount} 項目完了</p>
      <progress value={session.completedPromptCount} max={session.totalPromptCount}/>
      {prompt && <>
        <h3>{prompts[prompt.key]}</h3>
        <p>記録 {prompt.sampleCount} / {prompt.requiredSampleCount} 回
          {prompt.status === "needs-more" && !prompt.rejection && " ・ 姿勢を保ってもう一度記録してください。"}
        </p>
        {prompt.rejection && <p role="alert">{{
          "missing-position": "頭の位置を取得できません。位置を送信する設定にして、正面から調整し直してください。",
          "missing-frame": "顔を検出できません。カメラを確認してもう一度記録してください。",
          "missing-neutral": "正面を記録してから調整してください。",
          "insufficient-movement": "動きが小さいため記録できません。もう少し大きく動いてください。"
        }[prompt.rejection]}</p>}
      </>}
      {!tracked && !session.canFinish && <p className="settings-note">受信と顔の検出を確認してください。</p>}
    </div>
    <details>
      <summary>調整の手順</summary>
      <ol>{session.prompts.map(item => <li key={item.key}>{prompts[item.key]} ・ {item.status === "ok" ? "完了" : item.sampleCount + " / " + item.requiredSampleCount}</li>)}</ol>
    </details>
    <footer>
      <PlayerButton variant="ghost" disabled={busy} onClick={() => run(() => api.cancelCalibration({ sessionId }), "調整を取り消せませんでした。", true)}>調整を取り消す</PlayerButton>
      {!session.canFinish && <>
        <PlayerButton disabled={busy || !tracked || !prompt} onClick={() => run(() => api.recordCalibrationSample({ sessionId }), "記録できません。顔の検出を確認してください。")}>記録</PlayerButton>
        <PlayerButton variant="primary" disabled={busy || prompt?.status !== "ok"}
          onClick={() => run(() => api.advanceCalibrationPrompt({ sessionId }), "必要な回数を記録してください。")}>次へ</PlayerButton>
      </>}
      {session.canFinish && <PlayerButton variant="primary" disabled={busy || !name.trim()}
        onClick={() => run(() => api.finishCalibration({ displayName: name.trim(), sessionId }), "保存できません。再試行してください。", true)}>保存</PlayerButton>}
    </footer>
  </>;
}
