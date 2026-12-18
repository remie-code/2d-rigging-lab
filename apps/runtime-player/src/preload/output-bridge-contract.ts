import type { StageFrame } from "../shared/stage-frame";

export type OutputKind = "browser" | "spout2";

export const browserFallbackPortLabel = "Browser Source server running on fallback port";

export interface OutputStatus {
  readonly enabled: boolean;
  readonly state: "restoring" | "stopped" | "starting" | "running" | "stopping" | "error";
  readonly error: string | null;
  readonly settingsError: string | null;
  readonly saving?: boolean;
}

export interface RuntimePlayerOutputStatus {
  readonly revision: number;
  readonly frame: StageFrame;
  readonly frameError: string | null;
  readonly browser: OutputStatus;
  readonly spout2: OutputStatus;
  readonly senderName: string;
}

export interface RuntimePlayerOutputApi {
  getStatus(): Promise<RuntimePlayerOutputStatus>;
  setFrame(frame: StageFrame): Promise<RuntimePlayerOutputStatus>;
  retryFrame(): Promise<RuntimePlayerOutputStatus>;
  setEnabled(kind: OutputKind, enabled: boolean): Promise<RuntimePlayerOutputStatus>;
  retry(kind: OutputKind): Promise<RuntimePlayerOutputStatus>;
  onStatusChanged(listener: (status: RuntimePlayerOutputStatus) => void): () => void;
}
