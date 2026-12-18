import {
  Children,
  createElement,
  isValidElement,
  type ReactElement,
  type ReactNode
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { StagePage } from "./stage-page";
import { IconTextButton } from "./control-window-components";
import type { CharacterSelectionStatus } from "../preload/character-bridge-contract";
import type {
  RuntimePlayerInputProfileStatus
} from "../preload/input-profile-bridge-contract";
import {
  runtimePlayerStageViewCoordinateSpace,
  runtimePlayerStageWindowTitle,
  type RuntimePlayerStageMotionSettingsUpdate,
  type RuntimePlayerStageStateSnapshot
} from "../preload/runtime-player-bridge-contract";

describe("StagePage 3D preview", () => {
  const selectionStatus: CharacterSelectionStatus = {
    selectedModelId: "sky", displayedModelId: "sky", displayedKind: "3d",
    warningMessage: null, previewVisible: false
  };

  it("reopens a hidden preview independently of the 2D window and exposes the saved view and controls", () => {
    const onFocusStage = vi.fn();
    const onResetView = vi.fn();
    const onCenterModel = vi.fn();
    const state = createClosedStageState();
    const tree = createStagePageTree({
      selectionStatus, onFocusStage, onResetView, onCenterModel,
      stageState: {
        ...state,
        stageView: {
          ...state.stageView,
          transform: { ...state.stageView.transform, zoomScale: 1.25, pan: { x: -24, y: 32 } }
        }
      }
    });
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain("Hidden");
    expect(markup).toContain("Show 3D Preview");
    expect(markup).toContain("125%");
    expect(markup).toContain("x -24 / y 32");
    expect(markup).toMatch(/Drag.*move.*wheel.*zoom/i);
    expect(markup).toMatch(/hide.*Spout2/i);
    expect(markup).toMatch(/Browser Source.*transparent.*2D/i);
    expect(markup).not.toContain("Stage unavailable");
    expect(markup).not.toContain("Capture PNG");
    expect(markup).not.toContain("Arrange Stage");
    expect(markup).not.toContain("Stage Motion");
    clickButton(tree, "Show 3D Preview");
    expect(onFocusStage).toHaveBeenCalledOnce();
    expect(onResetView).not.toHaveBeenCalled();
    expect(onCenterModel).not.toHaveBeenCalled();
    clickButton(tree, "Reset View");
    clickButton(tree, "Center Model");
    expect(onResetView).toHaveBeenCalledOnce();
    expect(onCenterModel).toHaveBeenCalledOnce();
  });

  it("disables the preview action while visible and restores the 2D window controls after switching back", () => {
    const tree = createStagePageTree({ selectionStatus: { ...selectionStatus, previewVisible: true } });
    const visible = renderToStaticMarkup(tree);
    expect(findElementByAriaLabel(tree, "3D Preview Visible")?.disabled).toBe(true);
    expect(visible).not.toContain("Focus 3D Preview");
    expect(visible).not.toContain("Show 3D Preview");
    const restored = renderStagePageMarkup({
      selectionStatus: { selectedModelId: "day", displayedModelId: "day", displayedKind: "2d", warningMessage: null }
    });
    expect(restored).not.toContain("3D Preview");
    expect(restored).toContain("Focus Stage");
    expect(restored).toContain("Arrange Stage");
    expect(restored).toContain("Stage Motion");
    expect(restored).toContain("Capture PNG");
  });
});

describe("StagePage Stage Motion", () => {
  it("keeps framing and outputs available without exposing controls for an unknown drive", () => {
    const markup = renderStagePageMarkup({ drivenByPhysiology: null });
    expect(markup).toContain("Arrange Stage");
    expect(markup).toContain("Reset View");
    expect(markup).toContain("Browser Source Output");
    expect(markup).not.toContain("Stage Motion Enabled");
    expect(markup).not.toContain("Horizontal Follow");
  });

  it("renders compact Stage Motion controls with auto-save status", () => {
    const markup = renderStagePageMarkup({
      inputProfileStatus: createInputProfileStatus("ready")
    });

    expect(markup).toContain("Stage Motion");
    expect(markup).toContain("Enabled");
    expect(markup).toContain("Horizontal Follow");
    expect(markup).toContain("Depth Scale");
    expect(markup).toContain("Stabilization");
    expect(markup).toContain("Auto Save");
    expect(markup).toContain("Saved");
    expect(markup).toContain("80 px");
    expect(markup).toContain("120 px");
    expect(markup).toContain("6%");
    expect(markup).toContain("10%");
    expect(markup).toContain("0.03");
    expect(markup).toContain("8");
  });

  it("keeps Stage Motion above Browser Source without moving fallback before Browser Source", () => {
    const markup = renderStagePageMarkup({
      inputProfileStatus: createInputProfileStatus("ready")
    });

    const stageMotionIndex = markup.indexOf("Stage Motion");
    const browserSourceIndex = markup.indexOf("Browser Source Output");
    const fallbackIndex = markup.indexOf("Local Preview / Fallback");

    expect(stageMotionIndex).toBeGreaterThanOrEqual(0);
    expect(browserSourceIndex).toBeGreaterThan(stageMotionIndex);
    expect(fallbackIndex).toBeGreaterThan(browserSourceIndex);
  });

  it("renders a closed Stage as unavailable without stale ready or visible model state", () => {
    const markup = renderStagePageMarkup({
      stageState: createClosedStageState()
    });

    expect(markup).toContain("Unavailable");
    expect(markup).toContain("Stage unavailable");
    expect(markup).toContain("Not visible");
    expect(markup).not.toContain("Stage ready");
    expect(markup).not.toContain(">Visible</");
  });

  it("calls the Stage Motion update handler with partial setting updates", () => {
    const onUpdate = vi.fn();
    const tree = createStagePageTree({
      inputProfileStatus: createInputProfileStatus("ready"),
      onUpdateStageMotionSettings: onUpdate
    });

    changeCheckbox(tree, "Stage Motion Enabled", true);
    changeRange(tree, "Stage Motion Horizontal Follow Strength", "140");
    changeRange(tree, "Stage Motion Horizontal Follow Limit", "180");
    changeCheckbox(tree, "Stage Motion Horizontal Follow Invert", true);
    changeRange(tree, "Stage Motion Depth Scale Strength", "0.09");
    changeRange(tree, "Stage Motion Depth Scale Limit", "0.12");
    changeCheckbox(tree, "Stage Motion Depth Scale Invert", true);
    changeRange(tree, "Stage Motion Stabilization Dead Zone", "0.05");
    changeRange(tree, "Stage Motion Stabilization Reaction", "12.5");

    expect(onUpdate).toHaveBeenNthCalledWith(1, { enabled: true });
    expect(onUpdate).toHaveBeenNthCalledWith(2, {
      horizontal: {
        strengthPx: 140
      }
    });
    expect(onUpdate).toHaveBeenNthCalledWith(3, {
      horizontal: {
        limitPx: 180
      }
    });
    expect(onUpdate).toHaveBeenNthCalledWith(4, {
      horizontal: {
        invert: true
      }
    });
    expect(onUpdate).toHaveBeenNthCalledWith(5, {
      scale: {
        strength: 0.09
      }
    });
    expect(onUpdate).toHaveBeenNthCalledWith(6, {
      scale: {
        limit: 0.12
      }
    });
    expect(onUpdate).toHaveBeenNthCalledWith(7, {
      scale: {
        invert: true
      }
    });
    expect(onUpdate).toHaveBeenNthCalledWith(8, { deadZone: 0.05 });
    expect(onUpdate).toHaveBeenNthCalledWith(9, { reaction: 12.5 });
  });

  it("represents missing near/far calibration and wires the Input calibration route", () => {
    const onStartDepthScaleCalibration = vi.fn();
    const tree = createStagePageTree({
      inputProfileStatus: createInputProfileStatus("missing"),
      onStartDepthScaleCalibration
    });
    const markup = renderStagePageMarkup({
      inputProfileStatus: createInputProfileStatus("missing"),
      onStartDepthScaleCalibration
    });

    expect(markup).toContain("Depth Scale");
    expect(markup).toContain("Missing");
    expect(markup).toContain("Calibrate in Input");

    clickButton(tree, "Calibrate Depth Scale in Input");

    expect(onStartDepthScaleCalibration).toHaveBeenCalledOnce();
  });

  it("does not introduce mapping/editor controls or runtime parameter sliders", () => {
    const markup = renderStagePageMarkup({
      inputProfileStatus: createInputProfileStatus("ready")
    });

    expect(markup).not.toContain("Semantic Slots");
    expect(markup).not.toContain("Mapping Profile");
    expect(markup).not.toContain("Runtime Parameter");
    expect(markup).not.toContain("Face Angle");
  });
});

function renderStagePageMarkup(input: StagePageTestInput = {}): string {
  return renderToStaticMarkup(createStagePageTree(input));
}

function createStagePageTree(input: StagePageTestInput = {}): ReactElement {
  return createElement(StagePage, {
    selectionStatus: input.selectionStatus ?? null,
    drivenByPhysiology: input.drivenByPhysiology === undefined ? false : input.drivenByPhysiology,
    stageState: input.stageState ?? createStageState(),
    inputProfileStatus: input.inputProfileStatus ?? null,
    runtimeExportStatus: null,
    browserSourceStatus: null,
    onOpenOverview: noop,
    onFocusStage: input.onFocusStage ?? noop,
    onResetView: input.onResetView ?? noop,
    onCenterModel: input.onCenterModel ?? noop,
    onUpdateStageMotionSettings:
      input.onUpdateStageMotionSettings ?? noopStageMotionUpdate,
    onStartDepthScaleCalibration:
      input.onStartDepthScaleCalibration ?? noop,
    onSetArrangeMode: noop,
    onSetClickThrough: noop,
    onSetAlwaysOnTop: noop,
    onCopyBrowserSourceUrl: noop,
    onCopyWindowTitle: noop,
    stagePngCaptureBusy: false,
    onCaptureStagePng: noop,
    onOpenStagePngCaptureFolder: noop,
    onOpenRuntimeExport: noop,
    onRetryRuntimeExportRestore: noop
  });
}

function changeRange(
  node: ReactNode,
  ariaLabel: string,
  value: string
): void {
  const props = findElementByAriaLabel(node, ariaLabel);

  expect(props?.onChange).toBeTypeOf("function");
  props?.onChange?.({
    currentTarget: {
      value,
      checked: false
    }
  });
}

function changeCheckbox(
  node: ReactNode,
  ariaLabel: string,
  checked: boolean
): void {
  const props = findElementByAriaLabel(node, ariaLabel);

  expect(props?.onChange).toBeTypeOf("function");
  props?.onChange?.({
    currentTarget: {
      value: "",
      checked
    }
  });
}

function clickButton(node: ReactNode, ariaLabel: string): void {
  const props = findElementByAriaLabel(node, ariaLabel);

  expect(props?.disabled).not.toBe(true);
  expect(props?.onClick).toBeTypeOf("function");
  props?.onClick?.();
}

function findElementByAriaLabel(
  node: ReactNode,
  ariaLabel: string
): ElementProps | null {
  if (!isValidElement(node)) {
    return null;
  }

  if (node.type === IconTextButton && (node.props as ElementProps).label === ariaLabel) {
    return node.props as ElementProps;
  }

  if (typeof node.type === "function") {
    return findElementByAriaLabel(
      (node.type as ComponentFunction)(node.props),
      ariaLabel
    );
  }

  const props = node.props as ElementProps;

  if (props["aria-label"] === ariaLabel) {
    return props;
  }

  for (const child of Children.toArray(props.children)) {
    const match = findElementByAriaLabel(child, ariaLabel);
    if (match !== null) {
      return match;
    }
  }

  return null;
}

function noop(): void {
  return undefined;
}

function noopStageMotionUpdate(
  _update: RuntimePlayerStageMotionSettingsUpdate
): void {
  return undefined;
}

function createStageState(): RuntimePlayerStageStateSnapshot {
  return {
    stageWindow: {
      windowState: "created",
      bounds: {
        x: 10,
        y: 20,
        width: 1280,
        height: 720
      }
    },
    stageView: {
      renderStatus: {
        status: "ready",
        statusLabel: "Ready",
        message: "Stage ready",
        details: [],
        tone: "success",
        updatedAtIso: "2026-06-23T00:00:00.000Z"
      },
      transform: {
        zoomScale: 1,
        pan: {
          x: 0,
          y: 0
        },
        coordinateSpace: runtimePlayerStageViewCoordinateSpace
      }
    },
    stageMotion: {
      settings: {
        enabled: false,
        horizontal: {
          strengthPx: 80,
          limitPx: 120,
          invert: false
        },
        scale: {
          strength: 0.06,
          limit: 0.1,
          invert: false
        },
        deadZone: 0.03,
        reaction: 8
      }
    },
    persistence: {
      status: "saved",
      statusLabel: "Saved",
      storageLabel: "window-state/runtime-player.json",
      updatedAtIso: "2026-06-23T00:00:00.000Z",
      warningMessages: []
    },
    capture: {
      arrangeModeEnabled: false,
      clickThroughEnabled: false,
      alwaysOnTopEnabled: false,
      windowTitle: runtimePlayerStageWindowTitle,
      background: "transparent",
      stageUi: "hidden"
    }
  };
}

function createClosedStageState(): RuntimePlayerStageStateSnapshot {
  const state = createStageState();

  return {
    ...state,
    stageWindow: {
      windowState: "destroyed",
      bounds: null
    },
    stageView: {
      ...state.stageView,
      renderStatus: {
        status: "empty",
        statusLabel: "Stage unavailable",
        message: "Stage Window is closed. Use Focus Stage to reopen it.",
        details: [],
        tone: "neutral",
        updatedAtIso: "2026-06-27T00:00:00.000Z"
      }
    }
  };
}

function createInputProfileStatus(
  nearFarStatus: "ready" | "missing"
): RuntimePlayerInputProfileStatus {
  const activeProfile = {
    profileId: "profile-1",
    displayName: "Desk Profile",
    source: "ifacialmocap" as const,
    transport: "udp" as const,
    createdAtIso: "2026-06-23T00:00:00.000Z",
    updatedAtIso: "2026-06-23T00:00:00.000Z",
    rangeStatus: "calibrated" as const,
    calibrationSections: [
      {
        key: "head-rotation" as const,
        label: "Head rotation",
        status: "ready" as const
      },
      {
        key: "eyes-mouth" as const,
        label: "Eyes / mouth",
        status: "ready" as const
      },
      {
        key: "head-position-left-right" as const,
        label: "Head position left/right",
        status: "ready" as const
      },
      {
        key: "head-position-near-far" as const,
        label: "Head position near/far",
        status: nearFarStatus
      }
    ]
  };

  return {
    source: "ifacialmocap",
    transport: "udp",
    profileMode: "saved",
    activeProfileId: activeProfile.profileId,
    activeProfile,
    profiles: [activeProfile],
    storage: {
      state: "loaded",
      warningMessages: []
    },
    temporaryDefaultsActive: false,
    sessionNeutral: null,
    calibration: null
  };
}

type StagePageTestInput = {
  readonly selectionStatus?: CharacterSelectionStatus;
  readonly onFocusStage?: () => void;
  readonly onResetView?: () => void;
  readonly onCenterModel?: () => void;
  readonly drivenByPhysiology?: boolean | null;
  readonly stageState?: RuntimePlayerStageStateSnapshot;
  readonly inputProfileStatus?: RuntimePlayerInputProfileStatus | null;
  readonly onUpdateStageMotionSettings?: (
    update: RuntimePlayerStageMotionSettingsUpdate
  ) => void;
  readonly onStartDepthScaleCalibration?: () => void;
};

type ComponentFunction = (props: unknown) => ReactNode;

type ElementProps = {
  readonly label?: string;
  readonly disabled?: boolean;
  readonly "aria-label"?: unknown;
  readonly children?: ReactNode;
  readonly onClick?: () => void;
  readonly onChange?: (event: {
    readonly currentTarget: {
      readonly value: string;
      readonly checked: boolean;
    };
  }) => void;
};
