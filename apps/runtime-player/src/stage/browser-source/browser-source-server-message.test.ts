import { defaultStageFrame } from "../../shared/stage-frame";
import { describe, expect, it } from "vitest";

import {
  readBrowserSourceRuntimeExportResponse,
  readBrowserSourceServerMessage
} from "./browser-source-server-message";

describe("readBrowserSourceServerMessage", () => {
  it("sanitizes live parameter frames to the render-only frame shape", () => {
    const extraFrameKey = ["raw", "Frame"].join("");
    const message = readBrowserSourceServerMessage(JSON.stringify({
      type: "live-parameter-frame",
      protocolVersion: 2,
      sentAtIso: "2026-06-23T01:00:02.000Z",
      frame: {
        schemaVersion: "runtime-player-live-parameter-frame-v1",
        runtimeExport: {
          packageId: "pkg_fixture",
          packageRevision: 7,
          loadedAtIso: "2026-06-23T01:00:00.000Z"
        },
        sequence: 10,
        producedAtIso: "2026-06-23T01:00:01.000Z",
        sourceFrameTimestampMs: 1200,
        parameterValues: {
          ParamAngleX: 12.5,
          ParamIgnored: "not-a-number"
        },
        [extraFrameKey]: {
          secret: "must-not-survive"
        }
      }
    }));

    expect(message).toStrictEqual({
      type: "live-parameter-frame",
      protocolVersion: 2,
      sentAtIso: "2026-06-23T01:00:02.000Z",
      frame: {
        schemaVersion: "runtime-player-live-parameter-frame-v1",
        runtimeExport: {
          packageId: "pkg_fixture",
          packageRevision: 7,
          loadedAtIso: "2026-06-23T01:00:00.000Z"
        },
        sequence: 10,
        producedAtIso: "2026-06-23T01:00:01.000Z",
        sourceFrameTimestampMs: 1200,
        parameterValues: {
          ParamAngleX: 12.5
        }
      }
    });
    expect(JSON.stringify(message)).not.toContain("must-not-survive");
  });

  it("rejects invalid frames and legacy transforms on both HTTP and WebSocket", () => {
    const valid = {
      stageWindow: { bounds: null }, updatedAtIso: null, frame: defaultStageFrame,
      stageView: { transform: { coordinateSpace: "stage-frame-center-v2", zoomScale: 1.25, pan: { x: 10.5, y: -9 } } }
    };
    for (const stageDisplayState of [
      { ...valid, frame: undefined },
      { ...valid, frame: { ...defaultStageFrame, pixelHeight: 1280 } },
      { ...valid, stageView: { transform: { ...valid.stageView.transform, coordinateSpace: "stage-viewport-px-v1" } } }
    ]) {
      expect(readBrowserSourceServerMessage(JSON.stringify({
        type: "stage-display-state-changed", protocolVersion: 2,
        sentAtIso: "2026-06-23T01:00:02.000Z", stageDisplayState
      }))).toBeNull();
      expect(readBrowserSourceRuntimeExportResponse({
        status: "not-loaded", runtimeExport: null,
        runtimeExportStatus: {
          state: "empty", loaded: false, statusLabel: "No model", loadedAtIso: null, summary: null
        },
        stageDisplayState, activeVariantSelection: createDisabledActiveVariantSelection()
      })).toBeNull();
    }
  });

  it("rejects a v1 message even when its display data is already v2", () => {
    const stageDisplayState = {
      frame: defaultStageFrame, stageWindow: { bounds: null },
      stageView: { transform: null }, updatedAtIso: null
    };
    const message = {
      type: "stage-display-state-changed", protocolVersion: 1,
      sentAtIso: "2026-06-23T01:00:02.000Z", stageDisplayState
    };
    expect(readBrowserSourceServerMessage(JSON.stringify(message))).toBeNull();
    expect(readBrowserSourceServerMessage(JSON.stringify({ ...message, protocolVersion: 2 })))
      .toMatchObject({ stageDisplayState });
  });

  it("ignores unsupported server message families", () => {
    expect(readBrowserSourceServerMessage(JSON.stringify({
      type: "tracking-diagnostics",
      protocolVersion: 2,
      sentAtIso: "2026-06-23T01:00:02.000Z",
      blendshapes: {
        MouthSmileLeft: 0.5
      }
    }))).toBeNull();
  });

  it("reads Stage display state from resync and drops unrelated fields", () => {
    const message = readBrowserSourceServerMessage(JSON.stringify({
      type: "runtime-export-resync",
      protocolVersion: 2,
      runtimeExport: null,
      runtimeExportStatus: {
        state: "empty",
        loaded: false,
        statusLabel: "No model",
        loadedAtIso: null,
        summary: null
      },
      latestFrame: null,
      stageDisplayState: {
        frame: { ...defaultStageFrame, debug: "must-not-survive" },
        stageWindow: {
          bounds: {
            x: 100,
            y: 80,
            width: 1280,
            height: 720,
            debug: "must-not-survive"
          }
        },
        stageView: {
          transform: {
            zoomScale: 1.5,
            pan: {
              x: 24,
              y: -16
            },
            coordinateSpace: "stage-frame-center-v2",
            raw: "must-not-survive"
          }
        },
        updatedAtIso: "2026-06-23T01:00:00.000Z",
        diagnostics: {
          rawFrame: "must-not-survive"
        }
      },
      activeVariantSelection: {
        ...createActiveVariantSelection(),
        rawTrackingFrame: "must-not-survive",
        calibration: {
          debug: "must-not-survive"
        }
      },
      sentAtIso: "2026-06-23T01:00:02.000Z"
    }));

    expect(message).toMatchObject({
      type: "runtime-export-resync",
      stageDisplayState: {
        frame: defaultStageFrame,
        stageWindow: {
          bounds: {
            x: 100,
            y: 80,
            width: 1280,
            height: 720
          }
        },
        stageView: {
          transform: {
            zoomScale: 1.5,
            pan: {
              x: 24,
              y: -16
            },
            coordinateSpace: "stage-frame-center-v2"
          }
        },
        updatedAtIso: "2026-06-23T01:00:00.000Z"
      },
      activeVariantSelection: {
        schemaVersion: "runtime-player-active-variant-selection-v1",
        state: "ready",
        activeSelections: [
          {
            variantGroupId: "vgrp_expression",
            activeSelection: {
              kind: "singleSelect",
              variantId: "var_smile"
            }
          }
        ],
        updatedAtIso: "2026-06-23T01:00:00.000Z"
      }
    });
    expect(JSON.stringify(message)).not.toContain("must-not-survive");
  });

  it("reads active Variant selection updates without raw diagnostics", () => {
    const message = readBrowserSourceServerMessage(JSON.stringify({
      type: "active-variant-selection-changed",
      protocolVersion: 2,
      activeVariantSelection: {
        ...createActiveVariantSelection(),
        trackingFrame: {
          raw: "must-not-survive"
        },
        debug: "must-not-survive",
        calibration: "must-not-survive"
      },
      sentAtIso: "2026-06-23T01:00:03.000Z"
    }));

    expect(message).toStrictEqual({
      type: "active-variant-selection-changed",
      protocolVersion: 2,
      activeVariantSelection: createActiveVariantSelection(),
      sentAtIso: "2026-06-23T01:00:03.000Z"
    });
    expect(JSON.stringify(message)).not.toContain("must-not-survive");
  });

  it("ignores product runtime-core profiling control messages", () => {
    expect(readBrowserSourceServerMessage(JSON.stringify({
      type: "runtime-core-profiling-changed",
      protocolVersion: 2,
      runtimeCoreProfiling: "deep",
      rawFrame: "must-not-survive",
      token: "must-not-survive",
      sentAtIso: "2026-06-23T01:00:04.000Z"
    }))).toBeNull();
  });
});

describe("readBrowserSourceRuntimeExportResponse", () => {
  it("accepts the not-loaded response shape", () => {
    expect(readBrowserSourceRuntimeExportResponse({
      status: "not-loaded",
      runtimeExport: null,
      runtimeExportStatus: {
        state: "empty",
        loaded: false,
        statusLabel: "No model",
        loadedAtIso: null,
        summary: null
      },
      stageDisplayState: {
        frame: defaultStageFrame,
        stageWindow: {
          bounds: null
        },
        stageView: {
          transform: null
        },
        updatedAtIso: null
      },
      activeVariantSelection: createDisabledActiveVariantSelection()
    })).toStrictEqual({
      status: "not-loaded",
      runtimeExport: null,
      runtimeExportStatus: {
        state: "empty",
        loaded: false,
        statusLabel: "No model",
        loadedAtIso: null,
        summary: null
      },
      stageDisplayState: {
        frame: defaultStageFrame,
        stageWindow: {
          bounds: null
        },
        stageView: {
          transform: null
        },
        updatedAtIso: null
      },
      activeVariantSelection: createDisabledActiveVariantSelection(),
      effectiveDynamicsTuning: null
    });
  });
});

function createActiveVariantSelection() {
  return {
    schemaVersion: "runtime-player-active-variant-selection-v1",
    state: "ready",
    activeSelections: [
      {
        variantGroupId: "vgrp_expression",
        activeSelection: {
          kind: "singleSelect",
          variantId: "var_smile"
        }
      }
    ],
    updatedAtIso: "2026-06-23T01:00:00.000Z"
  };
}

function createDisabledActiveVariantSelection() {
  return {
    schemaVersion: "runtime-player-active-variant-selection-v1",
    state: "disabled",
    activeSelections: [],
    updatedAtIso: null
  };
}
