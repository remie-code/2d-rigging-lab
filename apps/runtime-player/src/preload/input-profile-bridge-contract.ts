import type {
  TrackingInputSource,
  TrackingInputTransport,
  TrackingVector3
} from "./input-tracking-frame-contract";

export type RuntimePlayerInputProfileMode =
  | "missing"
  | "saved"
  | "temporary-defaults"
  | "load-warning";

export type RuntimePlayerInputProfileStorageState =
  | "missing"
  | "loaded"
  | "read-failed";

export type RuntimePlayerInputProfileSummary = {
  readonly profileId: string;
  readonly displayName: string;
  readonly source: TrackingInputSource;
  readonly transport: TrackingInputTransport;
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
  readonly rangeStatus: "default" | "calibrated";
  readonly calibrationSections: readonly RuntimePlayerInputCalibrationSectionStatus[];
};

export type RuntimePlayerInputSessionNeutralSnapshot = {
  readonly capturedAtIso: string;
  readonly frameTimestampMs: number;
  readonly headRotationEulerDeg?: TrackingVector3;
  readonly headPositionRaw?: TrackingVector3;
  readonly leftEyeEulerDeg?: TrackingVector3;
  readonly rightEyeEulerDeg?: TrackingVector3;
  readonly jawOpen?: number;
  readonly mouthSmile?: number;
};

export type RuntimePlayerInputCalibrationPromptKey =
  | "look-forward"
  | "face-left"
  | "face-right"
  | "look-up"
  | "look-down"
  | "tilt-left"
  | "tilt-right"
  | "eyes-left"
  | "eyes-right"
  | "eyes-up"
  | "eyes-down"
  | "blink"
  | "open-mouth"
  | "smile"
  | "head-position-left"
  | "head-position-right"
  | "head-position-near"
  | "head-position-far"
  | "vowel-neutral"
  | "vowel-a"
  | "vowel-i"
  | "vowel-u"
  | "vowel-e"
  | "vowel-o";

export type RuntimePlayerInputCalibrationMode =
  | "full"
  | "missing-only"
  | "section";

export type RuntimePlayerInputCalibrationSectionKey =
  | "head-rotation"
  | "eyes-mouth"
  | "head-position-left-right"
  | "head-position-near-far"
  | "vowels";

export type RuntimePlayerInputCalibrationSectionReadiness =
  | "ready"
  | "missing";

export type RuntimePlayerInputCalibrationSectionStatus = {
  readonly key: RuntimePlayerInputCalibrationSectionKey;
  readonly label: string;
  readonly status: RuntimePlayerInputCalibrationSectionReadiness;
};

export type RuntimePlayerInputCalibrationPromptStatus =
  | "waiting"
  | "needs-more"
  | "ok";

export type RuntimePlayerInputCalibrationPromptSnapshot = {
  readonly rejection?: "missing-frame" | "missing-position" | "insufficient-movement" | "missing-neutral" | undefined;
  readonly key: RuntimePlayerInputCalibrationPromptKey;
  readonly label: string;
  readonly status: RuntimePlayerInputCalibrationPromptStatus;
  readonly sampleCount: number;
  readonly requiredSampleCount: number;
  readonly message: string;
};

export type RuntimePlayerInputCalibrationSnapshot = {
  readonly sessionId: string;
  readonly displayName: string;
  readonly mode: RuntimePlayerInputCalibrationMode;
  readonly section?: RuntimePlayerInputCalibrationSectionKey;
  readonly targetProfileId?: string;
  readonly startedAtIso: string;
  readonly currentPromptIndex: number;
  readonly currentPrompt:
    | RuntimePlayerInputCalibrationPromptSnapshot
    | null;
  readonly prompts: readonly RuntimePlayerInputCalibrationPromptSnapshot[];
  readonly completedPromptCount: number;
  readonly totalPromptCount: number;
  readonly canFinish: boolean;
};

/** Only present while the tracking host is bound to a 3D child. No raw poses cross this bridge. */
export type RuntimePlayerThreeDCalibrationStatus = {
  readonly generation: number;
  readonly phase: "loading" | "uncalibrated" | "calibrating" | "ready" | "failed" | "read-failed";
  readonly profileId: string | null;
  readonly valid: boolean;
  readonly revision: number;
  readonly tracking: "offline" | "tracked" | "untracked";
  readonly canLookForward: boolean;
  readonly message: string;
};

export type RuntimePlayerInputProfileStatus = {
  readonly source: "ifacialmocap";
  readonly transport: "udp";
  readonly profileMode: RuntimePlayerInputProfileMode;
  readonly activeProfileId?: string;
  readonly activeProfile: RuntimePlayerInputProfileSummary | null;
  readonly profiles: readonly RuntimePlayerInputProfileSummary[];
  readonly storage: {
    readonly state: RuntimePlayerInputProfileStorageState;
    readonly warningMessages: readonly string[];
  };
  readonly temporaryDefaultsActive: boolean;
  readonly sessionNeutral: RuntimePlayerInputSessionNeutralSnapshot | null;
  readonly threeDCalibration?: RuntimePlayerThreeDCalibrationStatus;
  readonly calibration: RuntimePlayerInputCalibrationSnapshot | null;
};

export type RuntimePlayerInputProfileActionResultKind =
  | "ok"
  | "unavailable"
  | "validation-error";

export type RuntimePlayerInputProfileActionResult = {
  /** A later selection owns the current feedback and status. */
  readonly superseded?: true;
  readonly result: RuntimePlayerInputProfileActionResultKind;
  readonly message: string;
  readonly status: RuntimePlayerInputProfileStatus;
};

export type RuntimePlayerInputProfileStartCalibrationRequest = {
  readonly profileId?: string | null;
  readonly displayName?: string;
  readonly mode?: RuntimePlayerInputCalibrationMode;
  readonly section?: RuntimePlayerInputCalibrationSectionKey;
};

export type RuntimePlayerInputProfileFinishCalibrationRequest = {
  readonly sessionId?: string;
  readonly displayName?: string;
};

export type RuntimePlayerInputProfileSetActiveRequest = {
  readonly profileId: string;
};

export type RuntimePlayerLookForwardRequest =
  | { readonly kind: "2d"; readonly profileId: string | null }
  | { readonly kind: "3d"; readonly profileId: string | null; readonly generation: number };

export type RuntimePlayerInputProfileApi = {
  readonly getStatus: () => Promise<RuntimePlayerInputProfileStatus>;
  readonly setActiveProfile: (
    request: RuntimePlayerInputProfileSetActiveRequest
  ) => Promise<RuntimePlayerInputProfileActionResult>;
  readonly useTemporaryDefaults: () => Promise<RuntimePlayerInputProfileActionResult>;
  readonly lookForward: (request?: RuntimePlayerLookForwardRequest) => Promise<RuntimePlayerInputProfileActionResult>;
  readonly startCalibration: (
    request?: RuntimePlayerInputProfileStartCalibrationRequest
  ) => Promise<RuntimePlayerInputProfileActionResult>;
  readonly cancelCalibration: (request?: { sessionId: string }) => Promise<RuntimePlayerInputProfileActionResult>;
  readonly recordCalibrationSample: (request?: { sessionId: string }) => Promise<RuntimePlayerInputProfileActionResult>;
  readonly advanceCalibrationPrompt: (request?: { sessionId: string }) => Promise<RuntimePlayerInputProfileActionResult>;
  readonly finishCalibration: (
    request?: RuntimePlayerInputProfileFinishCalibrationRequest
  ) => Promise<RuntimePlayerInputProfileActionResult>;
  readonly onStatusChanged: (
    callback: (status: RuntimePlayerInputProfileStatus) => void
  ) => () => void;
};
