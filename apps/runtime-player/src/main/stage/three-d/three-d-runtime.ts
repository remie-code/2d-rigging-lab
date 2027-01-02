import type { RuntimePlayerStageViewTransform } from "../../../preload/runtime-player-bridge-contract";
import type { StageFrame } from "../../../shared/stage-frame";
import type {
  Stage3dMotionApproval, Stage3dMotionCapabilities
} from "../../controllers/autonomous/control-channel/stage3d-motion-assets";
import { RuntimeSession } from "./runtime-session";

export { ThreeDRuntimeError, type ThreeDRuntimeErrorCode } from "./runtime-error";
export type ThreeDFrame = StageFrame;
export type ThreeDView = RuntimePlayerStageViewTransform;

interface Pose {
  headDeg: { x: number; y: number; z: number };
  positionM: { x: number; y: number; z: number };
  leftEyeDeg: { x: number; y: number; z: number };
  rightEyeDeg: { x: number; y: number; z: number };
}

/** observedMs uses the Stage monotonic clock. The transport adds ageMs at write time. */
export interface ThreeDInputSample extends Pose {
  /** iFacialMocap profile ranges, independent of the 3D forward pose and model gain. */
  blinkCalibration?: { leftMin: number; leftMax: number; rightMin: number; rightMax: number };
  /** Independent of the raw axes and the profile's saved calibration. Omitted means legacy direction. */
  motionMirror?: boolean;
  trackedStance?: boolean;
  sampleSeq: number;
  observedMs: number;
  tracked: boolean;
  weights: readonly { name: string; value: number }[];
  calibration: Pose & { revision: number; valid: boolean };
}

export interface ThreeDConfigure {
  manifestPath: string;
  /** The package's own model ID, not the Stage registration UUID. */
  modelId: string;
  sha256: string;
  frame: ThreeDFrame;
  view: ThreeDView;
  revision: number;
  senderName: string;
  previewVisible: boolean;
}

export interface ThreeDRuntimeOptions {
  /** Trusted executable and launch arguments supplied by Stage, never by a model. */
  executable: string;
  args?: readonly string[];
  configure: ThreeDConfigure;
  signal?: AbortSignal;
  timeouts?: Partial<{
    startupMs: number;
    controlMs: number;
    stopMs: number;
    pingMs: number;
    inputMs: number;
  }>;
  nowMs?: () => number;
  onFailure?: (error: Error) => void;
  onPreviewState?: (visible: boolean) => void;
  onViewChanged?: (view: ThreeDView, baseRevision: number) => void;
  onStaleView?: () => void;
  onInputTimeout?: () => void;
  onInputResumed?: () => void;
}

export interface ThreeDHandChannel {
  /** A missed ACK invalidates this generation before calling onTimeout. */
  begin(generation: number, motionMirror: boolean, onTimeout: () => void): boolean;
  stop(generation: number): boolean;
  submit(bytes: Uint8Array, transitUs: number): boolean;
}

type MotionOwner = { readonly owner: number; readonly generation: number };

export type ThreeDAutonomousEvent = MotionOwner & { readonly sectionIndex: number } & (
  | { readonly op: "begin" | "cancel" | "end" }
  | { readonly op: "play"; readonly performanceId: string; readonly attentionTargetId: string; readonly clipId: string }
);

export type ThreeDAutonomousGesture = MotionOwner & {
  readonly selectionSeq: number;
  readonly gestureId: string;
};

export interface ThreeDAutonomousFrame {
  readonly frameSeq: number;
  readonly mouth: Readonly<Record<"a" | "i" | "u" | "e" | "o" | "open", number>>;
  readonly neutral: (MotionOwner & {
    readonly selectionSeq: number;
    readonly poseId: string | null;
    readonly gestureId: string | null;
  }) | null;
  readonly gaze: {
    readonly x: number;
    readonly y: number;
    readonly strength: number;
    /** A new non-negative safe integer after clear, even if the clear frame is coalesced. */
    readonly epoch?: number;
  } | null;
}

export type ThreeDAutonomousCapabilities = Stage3dMotionCapabilities & {
  readonly sleeves: boolean;
  readonly profileIssue?: string;
};

export interface ThreeDAutonomousChannel {
  activate(
    approval: Stage3dMotionApproval, onGestureStarted?: (gesture: ThreeDAutonomousGesture) => void
  ): Promise<ThreeDAutonomousCapabilities>;
  sendEvent(event: ThreeDAutonomousEvent): boolean;
  sendFrame(frame: ThreeDAutonomousFrame): boolean;
  /** Revoke input synchronously while the Stage drains output and shuts down the child. */
  close?(): void;
}

export interface ThreeDRuntime {
  readonly autonomous?: ThreeDAutonomousChannel;
  /** Absent for older renderers that only support face input. */
  readonly hand?: ThreeDHandChannel;
  /** Only available while this session owns a live runtime. */
  readonly pid: number;
  /** Checked after an abnormal stop before releasing sender ownership. */
  readonly exitConfirmed?: boolean;
  /** Stage checks sender availability before enabling and independently inspects it afterwards. */
  setOutput(enabled: boolean): Promise<void>;
  /** Disable output first. Re-enabling requires a new authorization from Stage. */
  setFrame(frame: ThreeDFrame): Promise<void>;
  setView(view: ThreeDView, revision: number): Promise<void>;
  setPreview(visible: boolean): Promise<void>;
  ping(): Promise<void>;
  sendInput(sample: ThreeDInputSample): void;
  /** Drop the unsent observation on profile changes, retaining the in-flight ACK. */
  discardPendingInput(): void;
  /** All callers wait for the same shutdown, including process exit. */
  stop(): Promise<void>;
}

export async function startThreeDRuntime(options: ThreeDRuntimeOptions): Promise<ThreeDRuntime> {
  return new RuntimeSession(options).start();
}
