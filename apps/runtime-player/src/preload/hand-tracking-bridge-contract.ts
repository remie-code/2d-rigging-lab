export type HandTrackingPreferences = {
  readonly enabled: boolean;
  readonly cameraId: string | null;
};

export type HandCamera = { readonly id: string; readonly name: string };

export type HandTrackingStatus = {
  readonly preferences: HandTrackingPreferences;
  readonly revision: number;
  readonly state: "off" | "unavailable" | "idle" | "starting" | "running" | "retrying" | "error";
  readonly message: string;
  /** Common connection intent, independent of the arrival of face packets. */
  readonly connected: boolean;
  readonly saveState: "saved" | "saving" | "save-error" | "read-error";
};

export type HandPreviewPoint = { readonly x: number; readonly y: number };
export type HandPreviewSide = {
  readonly arm: readonly (HandPreviewPoint | null)[];
  readonly hand: readonly (HandPreviewPoint | null)[];
};
export type HandPreview = {
  readonly preview: string;
  readonly width: number;
  readonly height: number;
  readonly left: HandPreviewSide;
  readonly right: HandPreviewSide;
};

export type HandTrackingApi = {
  readonly getStatus: () => Promise<HandTrackingStatus>;
  readonly update: (patch: Partial<HandTrackingPreferences>) => Promise<HandTrackingStatus>;
  readonly listCameras: () => Promise<readonly HandCamera[]>;
  readonly setPreview: (enabled: boolean) => Promise<void>;
  readonly onStatusChanged: (listener: (status: HandTrackingStatus) => void) => () => void;
  readonly onPreview: (listener: (frame: HandPreview) => void) => () => void;
};
