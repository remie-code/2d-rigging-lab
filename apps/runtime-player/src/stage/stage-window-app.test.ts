import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  applyRuntimeVariantStatusToStageRenderer,
  StageArrangeOverlay,
  StageFrameGuide
} from "./stage-window-app";
import type {
  RuntimePlayerActiveVariantSelectionState,
  RuntimePlayerVariantControllerStatus
} from "../preload/runtime-variant-bridge-contract";

describe("StageFrameGuide", () => {
  it("centres the non-interactive preview guide at the frame aspect for either output resolution", () => {
    const guide = (pixelWidth: number, pixelHeight: number) => renderToStaticMarkup(
      createElement(StageFrameGuide, {
        frame: { logicalWidth: 1620, logicalHeight: 1920, pixelWidth, pixelHeight }
      })
    );
    const markup = guide(1080, 1280);
    expect(markup).toContain('class="stage-frame-guide"');
    expect(markup).toContain("pointer-events:none");
    expect(markup).toContain("margin:auto");
    expect(markup).toContain("width:min(100vw, 84.375vh)");
    expect(markup).toContain("height:min(100vh, 118.518");
    expect(guide(1620, 1920)).toBe(markup);
  });
});

describe("StageArrangeOverlay", () => {
  it("renders nothing in normal Stage mode", () => {
    expect(
      renderToStaticMarkup(
        createElement(StageArrangeOverlay, { enabled: false })
      )
    ).toBe("");
  });

  it("renders only a drag handle while arrange mode is enabled", () => {
    const markup = renderToStaticMarkup(
      createElement(StageArrangeOverlay, { enabled: true })
    );

    expect(markup).toContain("stage-arrange-overlay");
    expect(markup).toContain("stage-arrange-handle");
    expect(markup).not.toContain("<button");
  });
});

describe("StageWindowApp Variant propagation", () => {
  it("applies the current Runtime Variant selection to the native renderer", () => {
    const appliedSelections:
      Array<RuntimePlayerActiveVariantSelectionState | null> = [];
    const renderer = {
      setActiveVariantSelection: (
        selection: RuntimePlayerActiveVariantSelectionState | null
      ) => {
        appliedSelections.push(selection);
      }
    };
    const status = createVariantStatus();

    applyRuntimeVariantStatusToStageRenderer(renderer, status);

    expect(appliedSelections).toEqual([status.activeVariantSelection]);
  });
});

function createVariantStatus(): RuntimePlayerVariantControllerStatus {
  return {
    schemaVersion: "runtime-player-variant-controller-status-v1",
    state: "ready",
    statusLabel: "Variant switching ready",
    guidance: null,
    controlsEnabled: true,
    groups: [],
    activeVariantSelection: {
      schemaVersion: "runtime-player-active-variant-selection-v1",
      state: "ready",
      updatedAtIso: "2026-06-24T00:00:00.000Z",
      activeSelections: [
        {
          variantGroupId: "vgrp_expression",
          activeSelection: {
            kind: "singleSelect",
            variantId: "var_smile"
          }
        }
      ]
    },
    defaultActiveSelections: [],
    updatedAtIso: "2026-06-24T00:00:00.000Z"
  };
}
