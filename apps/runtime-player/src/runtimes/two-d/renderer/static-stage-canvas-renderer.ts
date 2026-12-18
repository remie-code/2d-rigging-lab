import {
  createRenderScene,
  type RenderScene
} from "@private-2d-rigging-lab/render-core";
import {
  createWebGl2RendererFromCanvas,
  type WebGl2Renderer
} from "@private-2d-rigging-lab/render-webgl2";
import type { RuntimeStateDto } from "@private-2d-rigging-lab/contracts";

import type { RuntimePlayerLiveParameterFrame } from "../../../preload/live-parameter-bridge-contract";
import type {
  RuntimePlayerStageRenderMetricsSnapshot
} from "../../../preload/performance-diagnostics-contract";
import type { RuntimeExportLoadedPayload } from "../../../preload/runtime-export-bridge-contract";
import type {
  RuntimePlayerEffectiveDynamicsTuningProfile
} from "../../../preload/dynamics-tuning-bridge-contract";
import type {
  RuntimePlayerActiveVariantSelectionState
} from "../../../preload/runtime-variant-bridge-contract";
import {
  cloneActiveVariantSelectionState
} from "../../../shared/runtime-export-variant-selection";
import {
  type RuntimeExportStageRenderInput
} from "./runtime-export-stage-scene";
import {
  createEvaluatedRuntimeExportStageRenderInput,
  type RuntimeExportStagePoseEvaluation,
  type RuntimeExportRenderInputEvaluationProfile
} from "./evaluated-runtime-export-stage-scene";
import {
  RuntimeExportEvaluationCache,
  createRuntimeExportEvaluationCacheKey
} from "./runtime-export-evaluation-cache";
import {
  RuntimeExportRuntimeModelInstanceCache
} from "./runtime-export-runtime-model-instance-cache";
import { createStageRuntimeDiagnosticDetails } from "./stage-render-diagnostics";
import { createStageViewport } from "./stage-viewport";
import {
  applyStagePanDelta,
  applyStageWheelZoom,
  centerStageViewTransform,
  createResetStageViewTransform,
  normalizeStageViewTransform,
  type StageViewTransform,
  type StageViewportPoint
} from "./stage-view-transform";
import { canApplyLiveParameterFrame } from "../../../shared/stage-live-parameter-frame-match";
import {
  containStageFrame,
  defaultStageFrame,
  parseStageFrame,
  type StageFrame
} from "../../../shared/stage-frame";

export interface StaticStageCanvasRenderer {
  setFrame(frame: StageFrame): void;
  setPayload(
    payload: RuntimeExportLoadedPayload,
    options?: StaticStagePayloadSetOptions
  ): StaticStageRenderResult;
  setActiveVariantSelection(
    activeVariantSelection: RuntimePlayerActiveVariantSelectionState | null
  ): void;
  setDynamicsTuning(
    effectiveDynamicsTuning: RuntimePlayerEffectiveDynamicsTuningProfile | null
  ): void;
  setLiveParameterFrame(frame: RuntimePlayerLiveParameterFrame): void;
  clearLiveParameterFrame(): void;
  /** Coalesces with pending live input, otherwise redraws the held pose. */
  requestRender(): void;
  getViewTransform(): StageViewTransform;
  setViewTransform(
    transform: StageViewTransform,
    options?: StaticStageViewTransformSetOptions
  ): void;
  setDisplayViewTransform(transform: StageViewTransform | null): void;
  setViewInteractionEnabled(enabled: boolean): void;
  resetView(): void;
  centerModel(): void;
  getRenderMetricsSnapshot(): StaticStageRenderMetricsSnapshot;
  /**
   * Redraws the pose the Stage is showing now and reads the canvas back as PNG
   * bytes in the same task (the drawing buffer is not preserved past it).
   */
  capturePngImage(): Uint8Array;
  clear(): void;
  dispose(): void;
}

export interface StaticStageCanvasRendererOptions {
  readonly frame?: StageFrame;
  /** Pixel dimensions independent of the display size and device pixel ratio. */
  readonly fixedCanvasSize?: { readonly width: number; readonly height: number };
  readonly onViewTransformChanged?: (transform: StageViewTransform) => void;
  /**
   * Runs synchronously after each timed draw, including initial and clear draws.
   * Read the drawing buffer in this task and handle any output errors here.
   */
  readonly onFrameRendered?: () => void;
  /** Runs synchronously before recovery clears the canvas. May dispose the renderer. */
  readonly onScheduledRenderError?: (error: unknown) => void;
  readonly onRenderMetricsChanged?: (
    snapshot: StaticStageRenderMetricsSnapshot
  ) => void;
}

export interface StaticStagePayloadSetOptions {
  readonly activeVariantSelection?: RuntimePlayerActiveVariantSelectionState | null;
}

export interface StaticStageViewTransformSetOptions {
  readonly notify?: boolean;
}

export interface StaticStageRenderResult {
  readonly runtimeDiagnosticDetails: readonly string[];
}

export type StaticStageRenderMetricsSnapshot =
  RuntimePlayerStageRenderMetricsSnapshot;

const emptyScene: RenderScene = createRenderScene({
  textureSources: [],
  drawables: []
});

export function createStaticStageCanvasRenderer(
  canvas: HTMLCanvasElement,
  options: StaticStageCanvasRendererOptions = {}
): StaticStageCanvasRenderer {
  const size = options.fixedCanvasSize;
  if (size !== undefined && (
    !Number.isSafeInteger(size.width) || size.width <= 0 ||
    !Number.isSafeInteger(size.height) || size.height <= 0
  )) {
    throw new RangeError("Fixed canvas dimensions must be positive integers.");
  }
  const frame = options.frame === undefined ? defaultStageFrame : requireFrame(options.frame);
  const renderer = createWebGl2RendererFromCanvas(canvas);
  if (renderer === undefined) {
    throw new Error("Stage WebGL2 context is unavailable.");
  }

  return new StaticStageCanvasRendererController(canvas, renderer, options, frame);
}

function requireFrame(value: StageFrame): StageFrame {
  const frame = parseStageFrame(value);
  if (!frame) throw new RangeError("Invalid Stage frame.");
  return frame;
}

class StaticStageCanvasRendererController implements StaticStageCanvasRenderer {
  private payload: RuntimeExportLoadedPayload | null = null;
  private readonly evaluationCache = new RuntimeExportEvaluationCache();
  private readonly runtimeModelInstances =
    new RuntimeExportRuntimeModelInstanceCache();
  private renderInput: RuntimeExportStageRenderInput | null = null;
  private liveRuntimeState: RuntimeStateDto | null = null;
  private activeVariantSelection: RuntimePlayerActiveVariantSelectionState | null =
    null;
  private effectiveDynamicsTuning: RuntimePlayerEffectiveDynamicsTuningProfile | null =
    null;
  private latestLiveParameterFrame: RuntimePlayerLiveParameterFrame | null = null;
  private hasPendingLiveParameterFrame = false;
  private scheduledAnimationFrameId: number | null = null;
  private lastLiveSourceTimestampMs: number | null = null;
  private lastAnimationFrameTimestampMs: number | null = null;
  private renderCount = 0;
  private scheduledRenderCount = 0;
  private immediateRenderCount = 0;
  private liveFrameMessageCount = 0;
  private stageViewTransformMessageCount = 0;
  private stageDisplayTransformMessageCount = 0;
  private duplicateTransformSkipCount = 0;
  private coalescedLiveFrameCount = 0;
  private lastRafDeltaMs: number | null = null;
  private rafDeltaSampleCount = 0;
  private lastRenderDurationMs: number | null = null;
  private renderDurationSampleCount = 0;
  private lastLiveRenderInputEvaluationDurationMs: number | null = null;
  private liveRenderInputEvaluationDurationSampleCount = 0;
  private compiledEvaluatorFrameCount = 0;
  private compiledRenderFrameCount = 0;
  private transientCompileCount = 0;
  private transientInstanceCount = 0;
  private publicSnapshotMaterializationCount = 0;
  private lastPoseEvaluationDurationMs: number | null = null;
  private poseEvaluationDurationSampleCount = 0;
  private lastSnapshotToRenderDrawableDurationMs: number | null = null;
  private snapshotToRenderDrawableDurationSampleCount = 0;
  private lastRenderInputSceneBuildDurationMs: number | null = null;
  private renderInputSceneBuildDurationSampleCount = 0;
  private lastRenderInputScaffoldBuildDurationMs: number | null = null;
  private renderInputScaffoldBuildDurationSampleCount = 0;
  private lastRenderInputClippingBuildDurationMs: number | null = null;
  private renderInputClippingBuildDurationSampleCount = 0;
  private lastScheduledFrameDurationMs: number | null = null;
  private scheduledFrameDurationSampleCount = 0;
  private viewTransform: StageViewTransform = createResetStageViewTransform();
  private displayViewTransform: StageViewTransform | null = null;
  private activePanPointerId: number | null = null;
  private lastPanPoint: StageViewportPoint | null = null;
  private viewInteractionEnabled = true;
  private readonly resizeObserver: ResizeObserver | undefined;
  private disposed = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly renderer: WebGl2Renderer,
    private readonly options: StaticStageCanvasRendererOptions,
    private frame: StageFrame
  ) {
    this.resizeObserver =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(() => {
            this.requestScheduledRender();
          });
    this.resizeObserver?.observe(canvas);
    window.addEventListener("resize", this.requestScheduledRender);
    canvas.addEventListener("wheel", this.handleWheel, { passive: false });
    canvas.addEventListener("pointerdown", this.handlePointerDown);
    canvas.addEventListener("pointermove", this.handlePointerMove);
    canvas.addEventListener("pointerup", this.handlePointerUp);
    canvas.addEventListener("pointercancel", this.handlePointerUp);
    canvas.addEventListener("lostpointercapture", this.handlePointerUp);
    this.renderCurrentImmediate();
  }

  setFrame(frame: StageFrame): void {
    if (this.disposed) return;
    const next = requireFrame(frame);
    if (next.logicalWidth === this.frame.logicalWidth &&
        next.pixelWidth === this.frame.pixelWidth && next.pixelHeight === this.frame.pixelHeight) return;
    if (this.activePanPointerId !== null) this.finishPan(this.activePanPointerId);
    this.frame = next;
    this.requestScheduledRender();
  }

  setPayload(
    payload: RuntimeExportLoadedPayload,
    options: StaticStagePayloadSetOptions = {}
  ): StaticStageRenderResult {
    if ("activeVariantSelection" in options) {
      this.activeVariantSelection = cloneActiveVariantSelectionState(
        options.activeVariantSelection ?? null
      );
    }
    this.evaluationCache.clear();
    this.runtimeModelInstances.clear();
    const renderInput = createEvaluatedRuntimeExportStageRenderInput(payload, {
      activeVariantSelection: this.activeVariantSelection,
      effectiveDynamicsTuning: this.effectiveDynamicsTuning,
      evaluationCache: this.evaluationCache,
      runtimeModelInstanceCache: this.runtimeModelInstances,
      poseEvaluationMode: "snapshot"
    });

    this.payload = payload;
    this.renderInput = renderInput;
    this.liveRuntimeState = renderInput.poseEvaluation.nextState;
    this.latestLiveParameterFrame = null;
    this.lastLiveSourceTimestampMs = null;
    this.hasPendingLiveParameterFrame = false;
    this.cancelScheduledRender();
    this.renderCurrentImmediate();

    return {
      runtimeDiagnosticDetails: createRuntimeDiagnosticDetails(
        renderInput.poseEvaluation
      )
    };
  }

  setActiveVariantSelection(
    activeVariantSelection: RuntimePlayerActiveVariantSelectionState | null
  ): void {
    const payload = this.payload;
    const previousEvaluationCacheKey = payload === null
      ? null
      : createRuntimeExportEvaluationCacheKey({
          payload,
          activeVariantSelection: this.activeVariantSelection,
          effectiveDynamicsTuning: this.effectiveDynamicsTuning
        });
    this.activeVariantSelection = cloneActiveVariantSelectionState(
      activeVariantSelection
    );
    const nextEvaluationCacheKey = payload === null
      ? null
      : createRuntimeExportEvaluationCacheKey({
          payload,
          activeVariantSelection: this.activeVariantSelection,
          effectiveDynamicsTuning: this.effectiveDynamicsTuning
        });

    if (payload === null || this.disposed) {
      return;
    }

    if (previousEvaluationCacheKey !== nextEvaluationCacheKey) {
      this.runtimeModelInstances.clear();
      this.liveRuntimeState = null;
    }

    if (
      this.latestLiveParameterFrame !== null &&
      canApplyLiveParameterFrame(this.latestLiveParameterFrame, payload)
    ) {
      this.hasPendingLiveParameterFrame = false;
      this.cancelScheduledRender();
      this.applyLatestLiveParameterFrameToRenderInput();
      this.renderCurrentImmediate();
      return;
    }

    const renderInput = createEvaluatedRuntimeExportStageRenderInput(
      payload,
      {
        activeVariantSelection: this.activeVariantSelection,
        effectiveDynamicsTuning: this.effectiveDynamicsTuning,
        evaluationCache: this.evaluationCache,
        runtimeModelInstanceCache: this.runtimeModelInstances
      }
    );
    this.renderInput = renderInput;
    this.liveRuntimeState = renderInput.poseEvaluation.nextState;
    this.cancelScheduledRender();
    this.renderCurrentImmediate();
  }

  setDynamicsTuning(
    effectiveDynamicsTuning: RuntimePlayerEffectiveDynamicsTuningProfile | null
  ): void {
    const previousKey = createDynamicsTuningRendererKey(
      this.effectiveDynamicsTuning
    );
    const nextProfile = cloneEffectiveDynamicsTuningProfile(
      effectiveDynamicsTuning
    );
    const nextKey = createDynamicsTuningRendererKey(nextProfile);

    if (previousKey === nextKey) {
      return;
    }

    this.effectiveDynamicsTuning = nextProfile;
    this.evaluationCache.clear();
    this.runtimeModelInstances.clear();
    this.liveRuntimeState = null;
    this.lastLiveSourceTimestampMs = null;
    this.hasPendingLiveParameterFrame = false;
    this.cancelScheduledRender();

    const payload = this.payload;
    if (payload === null || this.disposed) {
      return;
    }

    if (
      this.latestLiveParameterFrame !== null &&
      canApplyLiveParameterFrame(this.latestLiveParameterFrame, payload)
    ) {
      this.applyLatestLiveParameterFrameToRenderInput();
      this.renderCurrentImmediate();
      return;
    }

    const renderInput = createEvaluatedRuntimeExportStageRenderInput(
      payload,
      {
        activeVariantSelection: this.activeVariantSelection,
        effectiveDynamicsTuning: this.effectiveDynamicsTuning,
        evaluationCache: this.evaluationCache,
        runtimeModelInstanceCache: this.runtimeModelInstances
      }
    );
    this.renderInput = renderInput;
    this.liveRuntimeState = renderInput.poseEvaluation.nextState;
    this.renderCurrentImmediate();
  }

  setLiveParameterFrame(frame: RuntimePlayerLiveParameterFrame): void {
    if (
      this.disposed ||
      !canApplyLiveParameterFrame(frame, this.payload)
    ) {
      return;
    }

    this.liveFrameMessageCount += 1;
    if (this.hasPendingLiveParameterFrame) {
      this.coalescedLiveFrameCount += 1;
      this.reportRenderMetricsChanged();
    }

    this.latestLiveParameterFrame = frame;
    this.hasPendingLiveParameterFrame = true;
    this.requestScheduledRender();
  }

  clearLiveParameterFrame(): void {
    this.latestLiveParameterFrame = null;
    this.hasPendingLiveParameterFrame = false;
    this.lastLiveSourceTimestampMs = null;
    this.runtimeModelInstances.clear();
    this.liveRuntimeState = null;
    this.cancelScheduledRender();

    if (this.payload === null || this.disposed) {
      return;
    }

    const renderInput = createEvaluatedRuntimeExportStageRenderInput(
      this.payload,
      {
        activeVariantSelection: this.activeVariantSelection,
        effectiveDynamicsTuning: this.effectiveDynamicsTuning,
        evaluationCache: this.evaluationCache,
        runtimeModelInstanceCache: this.runtimeModelInstances
      }
    );
    this.renderInput = renderInput;
    this.liveRuntimeState = renderInput.poseEvaluation.nextState;
    this.renderCurrentImmediate();
  }

  getViewTransform(): StageViewTransform {
    return this.viewTransform;
  }

  setViewTransform(
    transform: StageViewTransform,
    options: StaticStageViewTransformSetOptions = {}
  ): void {
    const nextTransform = normalizeStageViewTransform(transform);
    this.stageViewTransformMessageCount += 1;
    if (
      this.displayViewTransform === null &&
      areStageViewTransformsEqual(this.viewTransform, nextTransform)
    ) {
      this.recordDuplicateTransformSkip();
      return;
    }

    this.viewTransform = nextTransform;
    this.displayViewTransform = null;
    this.requestScheduledRender();

    if (options.notify ?? true) {
      this.reportViewTransformChanged();
    }
  }

  setDisplayViewTransform(transform: StageViewTransform | null): void {
    const nextTransform = transform === null
      ? null
      : normalizeStageViewTransform(transform);
    this.stageDisplayTransformMessageCount += 1;

    if (areNullableStageViewTransformsEqual(this.displayViewTransform, nextTransform)) {
      this.recordDuplicateTransformSkip();
      return;
    }

    this.displayViewTransform = nextTransform;
    this.requestScheduledRender();
  }

  setViewInteractionEnabled(enabled: boolean): void {
    this.viewInteractionEnabled = enabled;

    if (!enabled && this.activePanPointerId !== null) {
      this.finishPan(this.activePanPointerId);
    }
  }

  resetView(): void {
    this.setViewTransform(createResetStageViewTransform());
  }

  centerModel(): void {
    this.setViewTransform(centerStageViewTransform(this.viewTransform));
  }

  getRenderMetricsSnapshot(): StaticStageRenderMetricsSnapshot {
    const evaluationCacheMetrics = this.evaluationCache.getMetricsSnapshot();
    const runtimeModelInstanceCacheMetrics =
      this.runtimeModelInstances.getMetricsSnapshot();
    const snapshot: StaticStageRenderMetricsSnapshot = {
      renderCount: this.renderCount,
      scheduledRenderCount: this.scheduledRenderCount,
      immediateRenderCount: this.immediateRenderCount,
      liveFrameMessageCount: this.liveFrameMessageCount,
      stageViewTransformMessageCount: this.stageViewTransformMessageCount,
      stageDisplayTransformMessageCount: this.stageDisplayTransformMessageCount,
      duplicateTransformSkipCount: this.duplicateTransformSkipCount,
      coalescedLiveFrameCount: this.coalescedLiveFrameCount,
      lastRafDeltaMs: this.lastRafDeltaMs,
      rafDeltaSampleCount: this.rafDeltaSampleCount,
      lastRenderDurationMs: this.lastRenderDurationMs,
      renderDurationSampleCount: this.renderDurationSampleCount,
      lastLiveRenderInputEvaluationDurationMs:
        this.lastLiveRenderInputEvaluationDurationMs,
      liveRenderInputEvaluationDurationSampleCount:
        this.liveRenderInputEvaluationDurationSampleCount,
      evaluationCacheHitCount:
        evaluationCacheMetrics.evaluationCacheHitCount,
      evaluationCacheMissCount:
        evaluationCacheMetrics.evaluationCacheMissCount,
      evaluationCacheInvalidationCount:
        evaluationCacheMetrics.evaluationCacheInvalidationCount,
      compiledEvaluatorFrameCount: this.compiledEvaluatorFrameCount,
      compiledRenderFrameCount: this.compiledRenderFrameCount,
      transientCompileCount: this.transientCompileCount,
      transientInstanceCount: this.transientInstanceCount,
      publicSnapshotMaterializationCount:
        this.publicSnapshotMaterializationCount,
      runtimeModelInstanceCacheHitCount:
        runtimeModelInstanceCacheMetrics.runtimeModelInstanceCacheHitCount,
      runtimeModelInstanceCacheMissCount:
        runtimeModelInstanceCacheMetrics.runtimeModelInstanceCacheMissCount,
      runtimeModelInstanceCacheInvalidationCount:
        runtimeModelInstanceCacheMetrics
          .runtimeModelInstanceCacheInvalidationCount,
      lastRuntimeModelCompileDurationMs:
        evaluationCacheMetrics.lastRuntimeModelCompileDurationMs,
      runtimeModelCompileDurationSampleCount:
        evaluationCacheMetrics.runtimeModelCompileDurationSampleCount,
      lastPoseEvaluationDurationMs: this.lastPoseEvaluationDurationMs,
      poseEvaluationDurationSampleCount:
        this.poseEvaluationDurationSampleCount,
      lastSnapshotToRenderDrawableDurationMs:
        this.lastSnapshotToRenderDrawableDurationMs,
      snapshotToRenderDrawableDurationSampleCount:
        this.snapshotToRenderDrawableDurationSampleCount,
      lastRenderInputSceneBuildDurationMs:
        this.lastRenderInputSceneBuildDurationMs,
      renderInputSceneBuildDurationSampleCount:
        this.renderInputSceneBuildDurationSampleCount,
      lastRenderInputScaffoldBuildDurationMs:
        this.lastRenderInputScaffoldBuildDurationMs,
      renderInputScaffoldBuildDurationSampleCount:
        this.renderInputScaffoldBuildDurationSampleCount,
      lastRenderInputClippingBuildDurationMs:
        this.lastRenderInputClippingBuildDurationMs,
      renderInputClippingBuildDurationSampleCount:
        this.renderInputClippingBuildDurationSampleCount,
      lastScheduledFrameDurationMs: this.lastScheduledFrameDurationMs,
      scheduledFrameDurationSampleCount:
        this.scheduledFrameDurationSampleCount,
      canvasWidth: this.canvas.width,
      canvasHeight: this.canvas.height,
      devicePixelRatio: getDevicePixelRatio()
    };

    return snapshot;
  }

  capturePngImage(): Uint8Array {
    if (this.disposed) {
      throw new Error("Stage renderer is disposed.");
    }

    // main may already see the model as loaded while this window has not
    // received the payload yet; an empty canvas is not a capture.
    if (this.renderInput === null) {
      throw new Error("Stage has not drawn the model yet.");
    }

    // preserveDrawingBuffer stays false (the default), so the buffer is only
    // readable until this task ends and the frame is composited. Redraw the held
    // render input (no re-evaluation, so the pose does not advance) and encode
    // it before yielding. toDataURL un-premultiplies, keeping alpha intact.
    this.renderCurrentImmediate();
    return decodePngDataUrl(this.canvas.toDataURL("image/png"));
  }

  clear(): void {
    this.payload = null;
    this.renderInput = null;
    this.liveRuntimeState = null;
    this.latestLiveParameterFrame = null;
    this.hasPendingLiveParameterFrame = false;
    this.lastLiveSourceTimestampMs = null;
    this.evaluationCache.clear();
    this.runtimeModelInstances.clear();
    this.cancelScheduledRender();
    this.renderCurrentImmediate();
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }

    this.disposed = true;
    this.resizeObserver?.disconnect();
    window.removeEventListener("resize", this.requestScheduledRender);
    this.canvas.removeEventListener("wheel", this.handleWheel);
    this.canvas.removeEventListener("pointerdown", this.handlePointerDown);
    this.canvas.removeEventListener("pointermove", this.handlePointerMove);
    this.canvas.removeEventListener("pointerup", this.handlePointerUp);
    this.canvas.removeEventListener("pointercancel", this.handlePointerUp);
    this.canvas.removeEventListener("lostpointercapture", this.handlePointerUp);
    this.cancelScheduledRender();
    this.evaluationCache.clear();
    this.runtimeModelInstances.clear();
    this.renderer.dispose();
  }

  requestRender(): void {
    this.requestScheduledRender();
  }

  private readonly requestScheduledRender = (): void => {
    if (this.disposed || this.scheduledAnimationFrameId !== null) {
      return;
    }

    this.scheduledAnimationFrameId = window.requestAnimationFrame((timestampMs) => {
      this.scheduledAnimationFrameId = null;
      this.recordAnimationFrameDelta(timestampMs);
      try {
        this.renderScheduledFrame();
      } catch (error) {
        console.error("Stage scheduled render failed.", error);
        try {
          this.options.onScheduledRenderError?.(error);
        } catch (notificationError) {
          console.error("Stage render error notification failed.", notificationError);
        }
        if (!this.disposed) {
          this.clear();
        }
      }
    });
  };

  private cancelScheduledRender(): void {
    if (this.scheduledAnimationFrameId === null) {
      return;
    }

    window.cancelAnimationFrame(this.scheduledAnimationFrameId);
    this.scheduledAnimationFrameId = null;
  }

  private renderScheduledFrame(): void {
    if (this.disposed) {
      return;
    }

    const scheduledFrameStartedAtMs = readCurrentTimeMs();
    if (this.hasPendingLiveParameterFrame) {
      this.applyLatestLiveParameterFrameToRenderInput();
    }

    this.renderCurrentScheduled(scheduledFrameStartedAtMs);
  }

  private applyLatestLiveParameterFrameToRenderInput(): void {
    const payload = this.payload;
    const liveFrame = this.latestLiveParameterFrame;
    this.hasPendingLiveParameterFrame = false;

    if (
      this.disposed ||
      liveFrame === null ||
      !canApplyLiveParameterFrame(liveFrame, payload)
    ) {
      return;
    }

    const deltaTimeMs = this.lastLiveSourceTimestampMs === null
      ? 0
      : Math.max(0, liveFrame.sourceFrameTimestampMs - this.lastLiveSourceTimestampMs);
    const evaluationStartedAtMs = readCurrentTimeMs();
    const renderInput = createEvaluatedRuntimeExportStageRenderInput(
      payload,
      {
        activeVariantSelection: this.activeVariantSelection,
        effectiveDynamicsTuning: this.effectiveDynamicsTuning,
        evaluationCache: this.evaluationCache,
        runtimeModelInstanceCache: this.runtimeModelInstances,
        authoredParameterValues: liveFrame.parameterValues,
        frameIndex: liveFrame.sequence,
        deltaTimeMs,
        resetReasons: []
      }
    );
    const evaluationDurationMs = Math.max(
      0,
      readCurrentTimeMs() - evaluationStartedAtMs
    );

    this.renderInput = renderInput;
    this.liveRuntimeState = renderInput.poseEvaluation.nextState;
    this.lastLiveSourceTimestampMs = liveFrame.sourceFrameTimestampMs;
    this.lastLiveRenderInputEvaluationDurationMs = evaluationDurationMs;
    this.liveRenderInputEvaluationDurationSampleCount += 1;
    this.recordLiveRenderInputEvaluationProfile(
      renderInput.evaluationProfile
    );
  }

  private renderCurrentScheduled(scheduledFrameStartedAtMs: number): void {
    this.renderCurrent("scheduled", {
      scheduledFrameStartedAtMs
    });
  }

  private renderCurrentImmediate(): void {
    this.renderCurrent("immediate");
  }

  private renderCurrent(
    mode: "scheduled" | "immediate",
    options: {
      readonly scheduledFrameStartedAtMs?: number;
    } = {}
  ): void {
    if (this.disposed) {
      return;
    }

    const startedAtMs = readCurrentTimeMs();
    const canvasSize = this.options.fixedCanvasSize ?? getDisplaySize(this.canvas);
    if (this.activePanPointerId !== null &&
        (this.canvas.width !== canvasSize.width || this.canvas.height !== canvasSize.height)) {
      this.finishPan(this.activePanPointerId);
    }
    if (this.canvas.width !== canvasSize.width) {
      this.canvas.width = canvasSize.width;
    }
    if (this.canvas.height !== canvasSize.height) {
      this.canvas.height = canvasSize.height;
    }
    const renderInput = this.renderInput;
    const scene = renderInput?.scene ?? emptyScene;
    const modelBounds = renderInput?.modelBounds ?? {
      x: 0,
      y: 0,
      width: canvasSize.width,
      height: canvasSize.height
    };

    this.renderer.render(
      scene,
      createStageViewport({
        viewportWidth: canvasSize.width,
        viewportHeight: canvasSize.height,
        frame: this.frame,
        modelBounds,
        viewTransform: this.displayViewTransform ?? this.viewTransform
      })
    );
    if (renderInput !== null) clearOutsideStageFrame(this.canvas, this.frame);
    const endedAtMs = readCurrentTimeMs();
    const durationMs = Math.max(0, endedAtMs - startedAtMs);
    this.lastRenderDurationMs = durationMs;
    this.renderDurationSampleCount += 1;
    this.renderCount += 1;
    if (mode === "scheduled") {
      this.scheduledRenderCount += 1;
      if (options.scheduledFrameStartedAtMs !== undefined) {
        this.lastScheduledFrameDurationMs = Math.max(
          0,
          endedAtMs - options.scheduledFrameStartedAtMs
        );
        this.scheduledFrameDurationSampleCount += 1;
      }
    } else {
      this.immediateRenderCount += 1;
    }
    this.options.onFrameRendered?.();
    this.reportRenderMetricsChanged();
  }

  private readonly handleWheel = (event: WheelEvent): void => {
    if (
      !shouldHandleStageViewInteraction({
        disposed: this.disposed,
        viewInteractionEnabled: this.viewInteractionEnabled,
        hasRenderInput: this.renderInput !== null
      })
    ) {
      return;
    }

    const anchor = getStageAnchor(this.canvas, this.frame, event);
    if (anchor === null) return;
    event.preventDefault();
    const hadDisplayViewTransform = this.displayViewTransform !== null;
    this.displayViewTransform = null;
    const nextTransform = applyStageWheelZoom({
      transform: this.viewTransform,
      wheelDeltaY: normalizeWheelDeltaY(event, this.canvas),
      anchor
    });
    if (
      !hadDisplayViewTransform &&
      areStageViewTransformsEqual(this.viewTransform, nextTransform)
    ) {
      this.recordDuplicateTransformSkip();
      return;
    }

    this.viewTransform = nextTransform;
    this.requestScheduledRender();
    this.reportViewTransformChanged();
  };

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (
      !shouldHandleStageViewInteraction({
        disposed: this.disposed,
        viewInteractionEnabled: this.viewInteractionEnabled,
        hasRenderInput: this.renderInput !== null
      }) ||
      event.button !== 0
    ) {
      return;
    }

    const anchor = getStageAnchor(this.canvas, this.frame, event);
    if (anchor === null) return;
    event.preventDefault();
    this.activePanPointerId = event.pointerId;
    this.lastPanPoint = anchor;
    safelySetPointerCapture(this.canvas, event.pointerId);
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (
      this.disposed ||
      !this.viewInteractionEnabled ||
      this.activePanPointerId !== event.pointerId ||
      this.lastPanPoint === null
    ) {
      if (!this.viewInteractionEnabled) {
        this.finishPan(event.pointerId);
      }
      return;
    }

    if ((event.buttons & 1) !== 1) {
      this.finishPan(event.pointerId);
      return;
    }

    event.preventDefault();
    const hadDisplayViewTransform = this.displayViewTransform !== null;
    this.displayViewTransform = null;
    // Pointer capture permits dragging beyond the frame after starting inside.
    const { scale } = containStageFrame(this.frame, this.canvas.width, this.canvas.height);
    const nextPanPoint = toStagePoint(this.canvas, getCanvasPoint(this.canvas, event), scale);
    const nextTransform = applyStagePanDelta(this.viewTransform, {
      x: nextPanPoint.x - this.lastPanPoint.x,
      y: nextPanPoint.y - this.lastPanPoint.y
    });
    this.lastPanPoint = nextPanPoint;
    if (
      !hadDisplayViewTransform &&
      areStageViewTransformsEqual(this.viewTransform, nextTransform)
    ) {
      this.recordDuplicateTransformSkip();
      return;
    }

    this.viewTransform = nextTransform;
    this.requestScheduledRender();
    this.reportViewTransformChanged();
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    this.finishPan(event.pointerId);
  };

  private finishPan(pointerId: number): void {
    if (this.activePanPointerId !== pointerId) {
      return;
    }

    safelyReleasePointerCapture(this.canvas, pointerId);
    this.activePanPointerId = null;
    this.lastPanPoint = null;
  }

  private reportViewTransformChanged(): void {
    this.options.onViewTransformChanged?.(this.viewTransform);
  }

  private recordDuplicateTransformSkip(): void {
    this.duplicateTransformSkipCount += 1;
    this.reportRenderMetricsChanged();
  }

  private recordAnimationFrameDelta(timestampMs: number): void {
    const resolvedTimestampMs = Number.isFinite(timestampMs)
      ? timestampMs
      : readCurrentTimeMs();

    if (this.lastAnimationFrameTimestampMs !== null) {
      this.lastRafDeltaMs = Math.max(
        0,
        resolvedTimestampMs - this.lastAnimationFrameTimestampMs
      );
      this.rafDeltaSampleCount += 1;
    }

    this.lastAnimationFrameTimestampMs = resolvedTimestampMs;
  }

  private recordLiveRenderInputEvaluationProfile(
    profile: RuntimeExportRenderInputEvaluationProfile | undefined
  ): void {
    if (profile === undefined) {
      return;
    }

    this.compiledEvaluatorFrameCount += profile.compiledEvaluatorFrameCount;
    this.compiledRenderFrameCount += profile.compiledRenderFrameCount;
    this.transientCompileCount += profile.transientCompileCount;
    this.transientInstanceCount += profile.transientInstanceCount;
    this.publicSnapshotMaterializationCount +=
      profile.publicSnapshotMaterializationCount;
    this.lastPoseEvaluationDurationMs = profile.poseEvaluationDurationMs;
    this.poseEvaluationDurationSampleCount += 1;
    this.lastSnapshotToRenderDrawableDurationMs =
      profile.snapshotToRenderDrawableDurationMs;
    this.snapshotToRenderDrawableDurationSampleCount += 1;
    this.lastRenderInputSceneBuildDurationMs =
      profile.renderInputSceneBuildDurationMs;
    this.renderInputSceneBuildDurationSampleCount += 1;
    this.lastRenderInputScaffoldBuildDurationMs =
      profile.renderInputScaffoldBuildDurationMs;
    this.renderInputScaffoldBuildDurationSampleCount += 1;
    this.lastRenderInputClippingBuildDurationMs =
      profile.renderInputClippingBuildDurationMs;
    this.renderInputClippingBuildDurationSampleCount += 1;
  }

  private reportRenderMetricsChanged(): void {
    if (this.options.onRenderMetricsChanged === undefined) {
      return;
    }

    this.options.onRenderMetricsChanged(this.getRenderMetricsSnapshot());
  }
}

function createRuntimeDiagnosticDetails(
  poseEvaluation: RuntimeExportStagePoseEvaluation
): readonly string[] {
  if (!("snapshot" in poseEvaluation)) {
    return [];
  }

  return createStageRuntimeDiagnosticDetails(
    poseEvaluation.snapshot.diagnostics
  );
}

export function shouldHandleStageViewInteraction(input: {
  readonly disposed: boolean;
  readonly viewInteractionEnabled: boolean;
  readonly hasRenderInput: boolean;
}): boolean {
  return (
    !input.disposed &&
    input.viewInteractionEnabled &&
    input.hasRenderInput
  );
}

export function decodePngDataUrl(dataUrl: string): Uint8Array {
  const prefix = "data:image/png;base64,";
  if (!dataUrl.startsWith(prefix)) {
    throw new Error("Stage canvas could not be encoded as PNG.");
  }

  const binary = atob(dataUrl.slice(prefix.length));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  return bytes;
}

function getDisplaySize(canvas: HTMLCanvasElement): {
  readonly width: number;
  readonly height: number;
} {
  const pixelRatio = getDevicePixelRatio();
  const canvasRect = canvas.getBoundingClientRect();
  const cssWidth = canvas.clientWidth || canvasRect.width || window.innerWidth;
  const cssHeight = canvas.clientHeight || canvasRect.height || window.innerHeight;
  const width = Math.max(1, Math.floor(cssWidth * pixelRatio));
  const height = Math.max(1, Math.floor(cssHeight * pixelRatio));

  return { width, height };
}

function areNullableStageViewTransformsEqual(
  left: StageViewTransform | null,
  right: StageViewTransform | null
): boolean {
  if (left === null || right === null) {
    return left === right;
  }

  return areStageViewTransformsEqual(left, right);
}

function areStageViewTransformsEqual(
  left: StageViewTransform,
  right: StageViewTransform
): boolean {
  return (
    left.zoomScale === right.zoomScale &&
    left.pan.x === right.pan.x &&
    left.pan.y === right.pan.y
  );
}

function readCurrentTimeMs(): number {
  return typeof performance === "undefined"
    ? Date.now()
    : performance.now();
}

function getDevicePixelRatio(): number {
  return Number.isFinite(window.devicePixelRatio)
    ? Math.max(1, window.devicePixelRatio)
    : 1;
}

function cloneEffectiveDynamicsTuningProfile(
  profile: RuntimePlayerEffectiveDynamicsTuningProfile | null
): RuntimePlayerEffectiveDynamicsTuningProfile | null {
  if (profile === null) {
    return null;
  }

  return {
    schemaVersion: profile.schemaVersion,
    revision: profile.revision,
    fingerprint: profile.fingerprint,
    updatedAtIso: profile.updatedAtIso,
    exportIdentity: {
      packageId: profile.exportIdentity.packageId,
      packageRevision: profile.exportIdentity.packageRevision,
      ...(profile.exportIdentity.packageHash === undefined
        ? {}
        : { packageHash: profile.exportIdentity.packageHash }),
      parameterSignatureHash: profile.exportIdentity.parameterSignatureHash
    },
    dynamicsSignatureHash: profile.dynamicsSignatureHash,
    groups: Object.fromEntries(
      Object.entries(profile.groups).map(([groupId, override]) => [
        groupId,
        { ...override }
      ])
    )
  };
}

function createDynamicsTuningRendererKey(
  profile: RuntimePlayerEffectiveDynamicsTuningProfile | null
): string {
  if (profile === null) {
    return "none";
  }

  return [
    profile.schemaVersion,
    profile.revision,
    profile.fingerprint,
    profile.dynamicsSignatureHash
  ].join("|");
}

// Keep the model's own mask pass intact. Clear both bars on the final
// framebuffer before capture or presentation, including after frame changes.
function clearOutsideStageFrame(canvas: HTMLCanvasElement, frame: StageFrame): void {
  const { width, height } = canvas;
  const clip = containStageFrame(frame, width, height);
  const x = Math.round(clip.x);
  const y = Math.round(clip.y);
  if (x === 0 && y === 0) return;
  const gl = canvas.getContext("webgl2");
  if (gl === null) throw new Error("Stage WebGL2 context is unavailable.");
  gl.enable(gl.SCISSOR_TEST);
  try {
    gl.clearColor(0, 0, 0, 0);
    const barWidth = x || width;
    const barHeight = y || height;
    gl.scissor(0, 0, barWidth, barHeight);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.scissor(width - barWidth, height - barHeight, barWidth, barHeight);
    gl.clear(gl.COLOR_BUFFER_BIT);
  } finally {
    gl.disable(gl.SCISSOR_TEST);
  }
}

function getStageAnchor(
  canvas: HTMLCanvasElement,
  frame: StageFrame,
  event: MouseEvent
): StageViewportPoint | null {
  const point = getCanvasPoint(canvas, event);
  const clip = containStageFrame(frame, canvas.width, canvas.height);
  if (point.x < clip.x || point.x > clip.x + clip.width ||
      point.y < clip.y || point.y > clip.y + clip.height) return null;
  return toStagePoint(canvas, point, clip.scale);
}

function getCanvasPoint(
  canvas: HTMLCanvasElement,
  event: MouseEvent
): StageViewportPoint {
  const rect = canvas.getBoundingClientRect();
  const cssWidth = rect.width || canvas.clientWidth || window.innerWidth || 1;
  const cssHeight = rect.height || canvas.clientHeight || window.innerHeight || 1;
  return {
    x: (event.clientX - rect.left) * (canvas.width / cssWidth),
    y: (event.clientY - rect.top) * (canvas.height / cssHeight)
  };
}

function toStagePoint(
  canvas: HTMLCanvasElement,
  point: StageViewportPoint,
  scale: number
): StageViewportPoint {
  return {
    x: (point.x - canvas.width / 2) / scale,
    y: (point.y - canvas.height / 2) / scale
  };
}

function normalizeWheelDeltaY(
  event: WheelEvent,
  canvas: HTMLCanvasElement
): number {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
    return event.deltaY * 16;
  }

  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
    return event.deltaY * (canvas.clientHeight || window.innerHeight || 1);
  }

  return event.deltaY;
}

function safelySetPointerCapture(
  canvas: HTMLCanvasElement,
  pointerId: number
): void {
  try {
    canvas.setPointerCapture(pointerId);
  } catch {
    // Pointer capture is best-effort; panning still works while events arrive.
  }
}

function safelyReleasePointerCapture(
  canvas: HTMLCanvasElement,
  pointerId: number
): void {
  try {
    if (canvas.hasPointerCapture(pointerId)) {
      canvas.releasePointerCapture(pointerId);
    }
  } catch {
    // Ignore release races from pointer cancel/lostpointercapture.
  }
}
