import type { RuntimePlayerInputStatus } from "../../preload/input-bridge-contract";
import type { InputPreferencesStatus } from "../../preload/input-preferences-bridge-contract";
import type { RuntimePlayerInputProfileStatus, RuntimePlayerLookForwardRequest } from "../../preload/input-profile-bridge-contract";
import type { PlayerSurfaceProps } from "../player-ui";

export type TrackingSnapshot = {
  input: RuntimePlayerInputStatus | null;
  profile: RuntimePlayerInputProfileStatus | null;
  preferences: InputPreferencesStatus | null;
};

export function createLookForwardRequest(profile: RuntimePlayerInputProfileStatus): RuntimePlayerLookForwardRequest {
  const three = profile.threeDCalibration;
  return three
    ? { kind: "3d", profileId: three.profileId, generation: three.generation }
    : { kind: "2d", profileId: profile.activeProfileId ?? null };
}

export type ReceiveAction = "start" | "stop" | "refresh";
type Tone = "neutral" | "success" | "warning" | "error";
type Connection = {
  label: string;
  tone: Tone;
  action: ReceiveAction;
  button: string;
  detail?: string;
};

export function connectionView({ input, preferences }: TrackingSnapshot, handConnected = false): Connection {
  const retry = { action: "refresh", button: "再確認", tone: "error" } as const;
  const stop = { action: "stop", button: "停止" } as const;
  // Keep common stop reachable even if the face receiver failed to bind.
  if (handConnected && (!input || input.connectionState === "error" || input.connectionState === "idle")) {
    return { ...stop, label: input?.connectionState === "error" ? "受信失敗" : "顔の受信待ち", tone: "warning" };
  }
  if (!input) return { ...retry, label: "取得失敗" };
  switch (input.connectionState) {
    case "receiving":
      return {
        ...stop, label: "受信中", tone: "success",
        ...(input.estimatedFps === undefined ? {} : { detail: Math.round(input.estimatedFps) + " fps" })
      };
    case "listening":
      return input.diagnostics.handshake?.result === "error"
        ? { ...stop, label: "受信待ち", tone: "warning", detail: "要求失敗" }
        : { ...stop, label: "受信待ち", tone: "neutral" };
    case "stale":
      return { ...stop, label: "受信途絶", tone: "warning" };
    case "error":
      return { action: "start", button: "再試行", label: "受信失敗", tone: "error" };
    case "idle":
      if (!preferences) return { ...retry, label: "設定取得失敗" };
      if (preferences.saveState === "read-error") {
        return { ...retry, label: "設定読込失敗" };
      }
      return { action: "start", button: "開始", label: "停止中", tone: "neutral" };
  }
}

type Front = { disabled: boolean; first: string; second: string; warning?: boolean };
const unavailable = (first: string, second: string, warning = false): Front =>
  ({ disabled: true, first, second, warning });

export function hasCalibrationFrame(input: RuntimePlayerInputStatus | null | undefined) {
  const frame = input?.diagnostics.trackingFrame;
  // The 2D adapter scales all numeric weights, including trackingStatus-1.
  const tracked = frame?.blendshapes.trackingStatus;
  return input?.connectionState === "receiving" && !!frame?.head.rotationEulerDeg &&
    !frame.debug?.malformedSegmentCount && (tracked === undefined || tracked === 0.01);
}

export function frontView(
  { input, profile, preferences }: TrackingSnapshot,
  selection: PlayerSurfaceProps["selection"]
): Front {
  if (!input) return unavailable("受信状態を取得できません", "再確認してください", true);
  if (input.connectionState === "idle") {
    if (!preferences || preferences.saveState === "read-error") {
      return unavailable("設定を確認してください", "設定 → トラッキング", true);
    }
    return unavailable("受信を開始してください", "UDP " + preferences.preferences.receivePort);
  }
  if (input.connectionState === "error") {
    return unavailable(input.errorMessage?.includes("EADDRINUSE") ? "ポートを使用中です" : "受信できません",
      "UDP " + input.receivePort + " を確認", true);
  }
  if (input.connectionState === "listening") {
    return unavailable("iPhoneからの送信待ち", "UDP " + input.receivePort);
  }
  if (input.connectionState === "stale") return unavailable("入力が途切れました", "送信元を確認してください", true);
  if (!selection || selection.pending || selection.status.loading) return unavailable("モデルを確認中", "切替後に合わせられます");
  if (!selection.status.displayedKind) return unavailable("モデルを選択してください", "人物名から選択できます");
  if (!profile) return unavailable("校正情報の取得失敗", "再確認してください", true);
  const three = profile.threeDCalibration;
  if ((selection.status.displayedKind === "3d") !== !!three) {
    return unavailable("入力先を確認中", "切替後に合わせられます");
  }
  if (three) {
    const storage = three.profileId === null ? "今回のみ" : "プロファイルに保存";
    if (three.phase === "loading") return unavailable("3Dの正面を読込中", "そのままお待ちください");
    if (three.phase === "read-failed") return unavailable("3Dの正面を読込不可", "設定で別の校正を選択", true);
    if (three.phase === "calibrating") return unavailable("正面を向いて静止", "3D・" + storage);
    if (three.tracking !== "tracked" || !three.canLookForward) {
      return unavailable(three.tracking === "untracked" ? "顔を検出できません" : "顔の追跡待ち", "カメラを見てください");
    }
    if (three.phase === "failed") return {
      disabled: false, first: "正面合わせに失敗", second: three.valid ? "前の正面を維持・再試行" : "静止して再試行", warning: true
    };
    return { disabled: false, first: "正面で0.8秒静止", second: "3D・" + storage };
  }
  if (!hasCalibrationFrame(input)) {
    return unavailable("顔を検出できません", "カメラを見てください");
  }
  if (profile.profileMode === "missing") return unavailable("入力プロファイル未選択", "設定 → トラッキング", true);
  return {
    disabled: false, first: profile.sessionNeutral ? "正面合わせ済み" : "正面を向いてください",
    second: "2D・今回のみ"
  };
}
