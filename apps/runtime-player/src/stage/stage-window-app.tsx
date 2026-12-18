import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import type { StageFrame } from "../shared/stage-frame";

import type { RuntimeExportLoadedPayload } from "../preload/runtime-export-bridge-contract";
import type {
  RuntimePlayerEffectiveDynamicsTuningProfile
} from "../preload/dynamics-tuning-bridge-contract";
import type {
  RuntimePlayerStageArrangeState,
  RuntimePlayerStageViewTransform,
  RuntimePlayerStageViewStatusReport
} from "../preload/runtime-player-bridge-contract";
import type {
  RuntimePlayerVariantControllerStatus
} from "../preload/runtime-variant-bridge-contract";
import type {
  RuntimePlayerStagePngCaptureReport
} from "../preload/stage-png-capture-bridge-contract";
import {
  createStagePngCaptureReport,
  createStagePngCaptureUnavailableReport
} from "./stage-png-capture/stage-png-capture-report";
import {
  createStaticStageCanvasRenderer,
  type StaticStageCanvasRenderer,
  type StaticStageRenderMetricsSnapshot
} from "../runtimes/two-d/renderer/static-stage-canvas-renderer";
import {
  readStageViewTransform,
  serializeStageViewTransform,
  type StageViewTransform
} from "../runtimes/two-d/renderer/stage-view-transform";

type StageRenderState = "empty" | "loaded" | "error";

export function StageWindowApp(): ReactElement {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [renderState, setRenderState] = useState<StageRenderState>("empty");
  const [arrangeModeEnabled, setArrangeModeEnabled] = useState(false);
  const [frame, setFrame] = useState<StageFrame | null>(null);

  useEffect(() => {
    let active = true;
    const canvas = canvasRef.current;
    if (canvas === null) {
      return () => {
        active = false;
      };
    }

    let renderer: StaticStageCanvasRenderer;
    try {
      renderer = createStaticStageCanvasRenderer(canvas, {
        onViewTransformChanged: reportStageViewTransform,
        onRenderMetricsChanged: reportStageRenderMetrics
      });
    } catch (error) {
      console.error("Stage renderer setup failed.", error);
      reportStageViewStatus(createStageErrorStatusReport({
        message: "Stage renderer setup failed.",
        error
      }));
      setRenderState("error");
      // Answer capture requests at once instead of letting main time out.
      const unsubscribeUnavailablePngCapture =
        window.runtimePlayerStage.stagePngCapture.onCaptureRequested(
          (request) => {
            reportStagePngCapture(
              createStagePngCaptureUnavailableReport(request)
            );
          }
        );
      return () => {
        active = false;
        unsubscribeUnavailablePngCapture();
      };
    }

    applyActiveVariantSelection(renderer);
    applyEffectiveDynamicsTuning(renderer);
    reportStageViewStatus(createStageEmptyStatusReport());

    const applyArrangeState = (state: RuntimePlayerStageArrangeState): void => {
      if (!active) {
        return;
      }

      renderer.setViewInteractionEnabled(!state.arrangeModeEnabled);
      setArrangeModeEnabled(state.arrangeModeEnabled);
    };

    // A reopened window can receive a model before its frame and saved view.
    // Only the newest payload may render once both have arrived.
    let hasFrame = false;
    let hasView = false;
    let payloadChanged = false;
    let liveRevision = 0;
    let pendingPayload: RuntimeExportLoadedPayload | null = null;
    const renderPayload = (payload: RuntimeExportLoadedPayload): void => {
      if (!active) {
        return;
      }
      if (!hasFrame || !hasView) {
        pendingPayload = payload;
        return;
      }
      pendingPayload = null;

      try {
        const result = renderer.setPayload(payload);
        reportStageViewStatus(createStageLoadedStatusReport(result));
        setRenderState("loaded");
        const revision = ++liveRevision;
        window.runtimePlayerStage.liveParameters.getLatestFrame()
          .then((latest) => {
            if (active && revision === liveRevision && latest !== null) {
              renderer.setLiveParameterFrame(latest);
            }
          })
          .catch((error: unknown) => {
            console.error("Stage live parameter frame read failed.", error);
          });
      } catch (error) {
        console.error("Stage render failed.", error);
        clearRendererAfterError(renderer);
        reportStageViewStatus(createStageErrorStatusReport({
          message: "Stage render failed.",
          error
        }));
        setRenderState("error");
      }
    };

    const clearStage = (): void => {
      if (!active) {
        return;
      }
      pendingPayload = null;
      liveRevision++;

      try {
        renderer.clear();
        reportStageViewStatus(createStageEmptyStatusReport());
        setRenderState("empty");
      } catch (error) {
        console.error("Stage clear failed.", error);
        reportStageViewStatus(createStageErrorStatusReport({
          message: "Stage clear failed.",
          error
        }));
        setRenderState("error");
      }
    };

    const reportViewError = (error: unknown): void => {
      if (!active) return;
      clearRendererAfterError(renderer);
      reportStageViewStatus(createStageErrorStatusReport({
        message: "Stage frame or view could not be applied.",
        error
      }));
      setRenderState("error");
    };
    const applyFrame = (next: StageFrame): void => {
      if (!active) return;
      try {
        renderer.setFrame(next);
        setFrame(next);
        hasFrame = true;
        if (pendingPayload) renderPayload(pendingPayload);
      } catch (error) {
        reportViewError(error);
      }
    };
    const applyView = (transform: RuntimePlayerStageViewTransform): void => {
      if (!active) return;
      try {
        renderer.setViewTransform(readStageViewTransform(transform), { notify: false });
        hasView = true;
        if (pendingPayload) renderPayload(pendingPayload);
      } catch (error) {
        reportViewError(error);
      }
    };
    const { stageView } = window.runtimePlayerStage;
    const unsubscribeFrame = stageView.onFrameChanged(applyFrame);
    const unsubscribeStageViewTransform = stageView.onApplyViewTransformRequested(applyView);
    stageView.getFrame()
      .then((initial) => { if (!hasFrame) applyFrame(initial); })
      .catch((error: unknown) => { if (!hasFrame) reportViewError(error); });
    stageView.getViewTransform()
      .then((initial) => { if (!hasView) applyView(initial); })
      .catch((error: unknown) => { if (!hasView) reportViewError(error); });
    window.runtimePlayerStage.runtimeExport.getLoadedPayload()
      .then((payload) => {
        if (payloadChanged) return;
        if (payload === null) {
          clearStage();
          return;
        }

        renderPayload(payload);
      })
      .catch(() => { if (!payloadChanged) clearStage(); });

    const unsubscribe =
      window.runtimePlayerStage.runtimeExport.onLoadedPayload((payload) => {
        payloadChanged = true;
        renderPayload(payload);
      });
    const unsubscribeStatus =
      window.runtimePlayerStage.runtimeExport.onStatusChanged((status) => {
        if (status.status !== "loaded") {
          payloadChanged = true;
          clearStage();
        }
      });
    const unsubscribeVariantStatus =
      window.runtimePlayerStage.variants.onStatusChanged((status) => {
        if (!active) {
          return;
        }

        applyRuntimeVariantStatusToStageRenderer(renderer, status);
      });
    const unsubscribeDynamicsTuning =
      window.runtimePlayerStage.dynamicsTuning.onEffectiveProfileChanged(
        (profile) => {
          if (!active) {
            return;
          }

          try {
            renderer.setDynamicsTuning(profile);
          } catch (error) {
            console.error("Stage dynamics tuning apply failed.", error);
            clearRendererAfterError(renderer);
            reportStageViewStatus(createStageErrorStatusReport({
              message: "Stage dynamics tuning apply failed.",
              error
            }));
            setRenderState("error");
          }
        }
      );
    const unsubscribeStageDisplayViewTransform =
      window.runtimePlayerStage.stageView.onApplyDisplayViewTransformRequested(
        (transform) => {
          if (!active) {
            return;
          }

          try {
            renderer.setDisplayViewTransform(
              transform === null ? null : readStageViewTransform(transform)
            );
          } catch (error) {
            console.error("Stage display transform apply failed.", error);
            clearRendererAfterError(renderer);
            reportStageViewStatus(createStageErrorStatusReport({
              message: "Stage display transform apply failed.",
              error
            }));
            setRenderState("error");
          }
        }
      );
    window.runtimePlayerStage.stageView.getArrangeState()
      .then(applyArrangeState)
      .catch((error: unknown) => {
        console.error("Stage arrange state read failed.", error);
      });
    const unsubscribeArrangeState =
      window.runtimePlayerStage.stageView.onArrangeStateChanged(
        applyArrangeState
      );
    const unsubscribeLiveParameters =
      window.runtimePlayerStage.liveParameters.onFrame((frame) => {
        if (!active) {
          return;
        }

        liveRevision++;
        renderer.setLiveParameterFrame(frame);
      });
    const unsubscribeLiveParameterClear =
      window.runtimePlayerStage.liveParameters.onCleared(() => {
        if (!active) {
          return;
        }

        liveRevision++;
        renderer.clearLiveParameterFrame();
      });
    const unsubscribePngCapture =
      window.runtimePlayerStage.stagePngCapture.onCaptureRequested((request) => {
        if (!active) {
          return;
        }

        // Redraw and read back synchronously, inside this IPC task.
        reportStagePngCapture(
          createStagePngCaptureReport(request, () => renderer.capturePngImage())
        );
      });

    return () => {
      active = false;
      unsubscribe();
      unsubscribeStatus();
      unsubscribeVariantStatus();
      unsubscribeDynamicsTuning();
      unsubscribeFrame();
      unsubscribeStageViewTransform();
      unsubscribeStageDisplayViewTransform();
      unsubscribeArrangeState();
      unsubscribeLiveParameters();
      unsubscribeLiveParameterClear();
      unsubscribePngCapture();
      renderer.dispose();
    };
  }, []);

  return (
    <main
      aria-label="Transparent capture stage"
      data-stage-render-state={renderState}
      className="stage-window-shell"
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="stage-render-canvas"
      />
      {frame !== null && <StageFrameGuide frame={frame} />}
      <StageArrangeOverlay enabled={arrangeModeEnabled} />
    </main>
  );
}

// Keep the guide outside the drawing buffer used for PNG capture.
export function StageFrameGuide({ frame }: { readonly frame: StageFrame }): ReactElement {
  const aspect = frame.logicalWidth / frame.logicalHeight;
  return (
    <div
      className="stage-frame-guide"
      aria-hidden="true"
      style={{
        position: "absolute",
        pointerEvents: "none",
        inset: 0,
        margin: "auto",
        width: `min(100vw, ${100 * aspect}vh)`,
        height: `min(100vh, ${100 / aspect}vw)`,
        boxShadow: "inset 0 0 0 1px #86e8dc, inset 0 0 0 2px #102a2acc"
      }}
    />
  );
}

function applyActiveVariantSelection(
  renderer: StaticStageCanvasRenderer
): void {
  window.runtimePlayerStage.variants.getStatus()
    .then((status) => {
      applyRuntimeVariantStatusToStageRenderer(renderer, status);
    })
    .catch((error: unknown) => {
      console.error("Stage Variant selection read failed.", error);
    });
}

export function applyRuntimeVariantStatusToStageRenderer(
  renderer: Pick<StaticStageCanvasRenderer, "setActiveVariantSelection">,
  status: RuntimePlayerVariantControllerStatus
): void {
  renderer.setActiveVariantSelection(status.activeVariantSelection);
}

function applyEffectiveDynamicsTuning(
  renderer: Pick<StaticStageCanvasRenderer, "setDynamicsTuning">
): void {
  window.runtimePlayerStage.dynamicsTuning.getEffectiveProfile()
    .then((profile: RuntimePlayerEffectiveDynamicsTuningProfile | null) => {
      renderer.setDynamicsTuning(profile);
    })
    .catch((error: unknown) => {
      console.error("Stage dynamics tuning read failed.", error);
    });
}

export function StageArrangeOverlay({
  enabled
}: {
  readonly enabled: boolean;
}): ReactElement | null {
  if (!enabled) {
    return null;
  }

  return (
    <div className="stage-arrange-overlay" aria-hidden="true">
      <div className="stage-arrange-handle">
        <span className="stage-arrange-grip" />
      </div>
    </div>
  );
}

function createStageLoadedStatusReport(input: {
  readonly runtimeDiagnosticDetails: readonly string[];
}): RuntimePlayerStageViewStatusReport {
  if (input.runtimeDiagnosticDetails.length > 0) {
    return {
      status: "warning",
      statusLabel: "Stage rendered with diagnostics",
      message: "Runtime evaluation completed with diagnostics.",
      details: input.runtimeDiagnosticDetails
    };
  }

  return {
    status: "ready",
    statusLabel: "Stage ready",
    message: "Stage is rendering the model.",
    details: []
  };
}

function createStageEmptyStatusReport(): RuntimePlayerStageViewStatusReport {
  return {
    status: "empty",
    statusLabel: "Stage empty",
    message: "No model is currently rendered on Stage.",
    details: []
  };
}

function createStageErrorStatusReport(input: {
  readonly message: string;
  readonly error: unknown;
}): RuntimePlayerStageViewStatusReport {
  return {
    status: "error",
    statusLabel: "Stage render error",
    message: input.message,
    details: [toErrorDetail(input.error)]
  };
}

function reportStageViewStatus(status: RuntimePlayerStageViewStatusReport): void {
  window.runtimePlayerStage.stageView.reportStatus(status).catch((error: unknown) => {
    console.error("Stage status report failed.", error);
  });
}

function reportStagePngCapture(
  report: RuntimePlayerStagePngCaptureReport
): void {
  window.runtimePlayerStage.stagePngCapture
    .reportCapture(report)
    .catch((error: unknown) => {
      console.error("Stage PNG capture report failed.", error);
    });
}

function reportStageViewTransform(transform: StageViewTransform): void {
  window.runtimePlayerStage.stageView
    .reportViewTransform(serializeStageViewTransform(transform))
    .catch((error: unknown) => {
      console.error("Stage view transform report failed.", error);
    });
}

function reportStageRenderMetrics(
  snapshot: StaticStageRenderMetricsSnapshot
): void {
  window.runtimePlayerStage.stageView
    .reportRenderMetrics(snapshot)
    .catch((error: unknown) => {
      console.error("Stage render metrics report failed.", error);
    });
}

function clearRendererAfterError(renderer: StaticStageCanvasRenderer): void {
  try {
    renderer.clear();
  } catch (error) {
    console.error("Stage clear after error failed.", error);
  }
}

function toErrorDetail(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return typeof error === "string"
    ? error
    : "Unknown Stage rendering error.";
}
