import type { RenderViewport } from "@private-2d-rigging-lab/render-core";

import { containStageFrame, defaultStageFrame, type StageFrame } from "../../../shared/stage-frame";
import type { StageModelBounds } from "./runtime-export-stage-scene";
import {
  composeStageViewportTransform,
  createResetStageViewTransform,
  type StageViewTransform
} from "./stage-view-transform";

export interface StageViewportInput {
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly frame?: StageFrame;
  readonly modelBounds: StageModelBounds;
  readonly paddingRatio?: number;
  readonly viewTransform?: StageViewTransform;
}

export function createStageViewport(input: StageViewportInput): RenderViewport {
  const viewportWidth = Math.max(1, Math.floor(input.viewportWidth));
  const viewportHeight = Math.max(1, Math.floor(input.viewportHeight));
  const { scale } = containStageFrame(input.frame ?? defaultStageFrame, viewportWidth, viewportHeight);
  const logical = composeStageViewportTransform(
    createInitialStageViewportTransform(input),
    input.viewTransform ?? createResetStageViewTransform()
  );

  return {
    width: viewportWidth,
    height: viewportHeight,
    stageToViewport: {
      scale: logical.scale * scale,
      translate: {
        x: viewportWidth / 2 + logical.translate.x * scale,
        y: viewportHeight / 2 + logical.translate.y * scale
      }
    }
  };
}

// Fit once in the original Spout2 logical space, using the exported bounds.
// Extra width reveals more of the same model at the same scale.
function createInitialStageViewportTransform(input: StageViewportInput): RenderViewport["stageToViewport"] {
  const paddingRatio = clamp(input.paddingRatio ?? 0.08, 0, 0.45);
  const availableWidth = defaultStageFrame.logicalWidth * (1 - paddingRatio * 2);
  const availableHeight = defaultStageFrame.logicalHeight * (1 - paddingRatio * 2);
  const modelWidth = Math.max(1, input.modelBounds.width);
  const modelHeight = Math.max(1, input.modelBounds.height);
  const scale = Math.min(
    availableWidth / modelWidth,
    availableHeight / modelHeight
  );

  return {
    scale,
    translate: {
      x: -(input.modelBounds.x + input.modelBounds.width / 2) * scale,
      y: -(input.modelBounds.y + input.modelBounds.height / 2) * scale
    }
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
