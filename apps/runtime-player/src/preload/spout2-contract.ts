import type { RuntimePlayerBrowserSourceStageViewTransform } from "./browser-source-status-contract";
import type { RuntimePlayerEffectiveDynamicsTuningProfile } from "./dynamics-tuning-bridge-contract";
import type { RuntimePlayerLiveParameterFrame } from "./live-parameter-bridge-contract";
import type { RuntimeExportLoadedPayload } from "./runtime-export-bridge-contract";
import type { RuntimePlayerActiveVariantSelectionState } from "./runtime-variant-bridge-contract";

export const spout2Size = { width: 1080, height: 1920 } as const;
export const spout2FrameBytes = spout2Size.width * spout2Size.height * 4;
export const spout2Channels = {
  ready: "spout2:ready",
  update: "spout2:update",
  pixels: "spout2:pixels",
  failure: "spout2:failure"
} as const;

export type Spout2Command =
  | {
      kind: "load";
      payload: RuntimeExportLoadedPayload;
      selection: RuntimePlayerActiveVariantSelectionState | null;
      dynamics: RuntimePlayerEffectiveDynamicsTuningProfile | null;
    }
  | { kind: "clear" }
  | { kind: "variants"; selection: RuntimePlayerActiveVariantSelectionState }
  | { kind: "dynamics"; dynamics: RuntimePlayerEffectiveDynamicsTuningProfile | null }
  | { kind: "live"; frame: RuntimePlayerLiveParameterFrame }
  | { kind: "reset" }
  | { kind: "display"; transform: RuntimePlayerBrowserSourceStageViewTransform | null };

export interface Spout2Update {
  readonly generation: number;
  readonly commands: readonly Spout2Command[];
}
