import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { InputPage } from "./input-page";
import { MappingPage } from "./mapping-page";
import { LiveControllerPage } from "./live-controller-page";
import { StageMotionPanel } from "./stage-motion-panel";
import { OverviewPage } from "./overview-page";
import {
  getControlWindowHeaderInputLabel,
  getControlWindowHeaderInputTone
} from "./control-window-app";
import {
  getInputStatusPillLabel,
  getInputStatusPillTone
} from "./control-window-formatters";
import type { PhysiologyStatus } from "../preload/physiology-bridge-contract";
import type { RuntimePlayerInputStatus } from "../preload/input-bridge-contract";
import type { RuntimePlayerInputProfileStatus } from "../preload/input-profile-bridge-contract";
import type {
  RuntimePlayerControlChannelStatus
} from "../preload/channel-bridge-contract";

const noop = (): void => undefined;

describe("Degraded解消 (autonomous host, DATA-driven empty states)", () => {
  it("Input page shows the no-tracking empty state, not connection controls", () => {
    const trackingMarkup = renderToStaticMarkup(
      createElement(InputPage, { ...inputPageProps(), drivenByPhysiology: false })
    );
    const autonomousMarkup = renderToStaticMarkup(
      createElement(InputPage, { ...inputPageProps(), drivenByPhysiology: true })
    );

    expect(autonomousMarkup).toContain(
      "This host has no tracking input; the body is driven by physiology and the channel."
    );
    // Tracking controls are gone on the autonomous host.
    expect(autonomousMarkup).not.toContain("Receive port");
    expect(trackingMarkup).toContain("Receive port");
  });

  it("Mapping page shows the no-tracking empty state, not the slot editor", () => {
    const autonomousMarkup = renderToStaticMarkup(
      createElement(MappingPage, {
        ...mappingPageProps(),
        drivenByPhysiology: true
      })
    );
    expect(autonomousMarkup).toContain(
      "This host has no tracking input; the body is driven by physiology and the channel."
    );
    expect(autonomousMarkup).not.toContain("Semantic Slots");
  });

  it("Live Controller Motion Safety routes to Physiology instead of the inert toggle", () => {
    const autonomousMarkup = renderToStaticMarkup(
      createElement(LiveControllerPage, {
        ...liveControllerProps(),
        drivenByPhysiology: true
      })
    );
    expect(autonomousMarkup).toContain(
      "Stage presence is driven by Physiology on this host."
    );
    expect(autonomousMarkup).toContain("Open Physiology");
    // The inert Stage Motion On/Off toggle is replaced.
    expect(autonomousMarkup).not.toContain("Toggle Stage Motion");
    expect(autonomousMarkup).not.toContain("Look Forward");
    expect(autonomousMarkup).toContain(">Physiology<");
  });

  it("Stage Motion panel shows the physiology-driven empty state", () => {
    const autonomousMarkup = renderToStaticMarkup(
      createElement(StageMotionPanel, {
        settings: null,
        persistenceLabel: "Checking",
        inputProfileStatus: null,
        drivenByPhysiology: true,
        onUpdateSettings: noop,
        onStartDepthScaleCalibration: noop
      })
    );
    expect(autonomousMarkup).toContain(
      "Stage presence is driven by Physiology on this host."
    );
    expect(autonomousMarkup).not.toContain("Horizontal Follow");
  });
});

describe("Header Input pill degraded替え (DATA-driven, no role query)", () => {
  it("reads Drive: Physiology (tone teal) on the Autonomous Host", () => {
    expect(
      getControlWindowHeaderInputLabel({
        drivenByPhysiology: true,
        inputStatus: null
      })
    ).toBe("Drive: Physiology");
    expect(
      getControlWindowHeaderInputTone({
        drivenByPhysiology: true,
        inputStatus: null
      })
    ).toBe("teal");
  });

  it("keeps the existing input-status header on the Tracking Host (no退行)", () => {
    // A receiving tracking host: the header must delegate to the existing formatter,
    // never showing the autonomous Drive label.
    const inputStatus = {
      connectionState: "receiving",
      estimatedFps: 60
    } as unknown as RuntimePlayerInputStatus;

    const label = getControlWindowHeaderInputLabel({
      drivenByPhysiology: false,
      inputStatus
    });
    const tone = getControlWindowHeaderInputTone({
      drivenByPhysiology: false,
      inputStatus
    });

    expect(label).not.toBe("Drive: Physiology");
    // Unchanged delegation to the pre-C4 formatters.
    expect(label).toBe(getInputStatusPillLabel(inputStatus));
    expect(tone).toBe(getInputStatusPillTone(inputStatus));
  });
});

describe("OverviewPage subsystem-availability layout", () => {
  it("withholds model actions while switching even with a previously ready tracking profile", () => {
    const profileStatus: RuntimePlayerInputProfileStatus = {
      source: "ifacialmocap", transport: "udp", profileMode: "temporary-defaults",
      activeProfile: null, profiles: [], storage: { state: "missing", warningMessages: [] },
      temporaryDefaultsActive: true, sessionNeutral: null, calibration: null,
      threeDCalibration: {
        generation: 1, phase: "ready", profileId: null, valid: true, revision: 1,
        tracking: "tracked", canLookForward: true, message: "Ready"
      }
    };
    const render = (loading: boolean, displayedKind: "2d" | "3d" | null) =>
      renderToStaticMarkup(createElement(OverviewPage, {
        ...overviewProps(), providesPhysiology: false, providesChannel: false,
        physiologyStatus: { available: false } as PhysiologyStatus, channelStatus: null,
        profileStatus, lookForwardAvailable: true,
        selectionStatus: { selectedModelId: "sky", displayedKind, loading, warningMessage: null }
      }));
    expect(render(false, "3d")).toContain("3D Look Forward");
    expect(render(false, "2d")).toContain("Mapping / Live");
    for (const previous of ["2d", "3d", null] as const) {
      const switching = render(true, previous);
      expect(switching).toContain("Character &amp; Model");
      expect(switching).toContain("Outputs");
      expect(switching).not.toContain("Look Forward");
      expect(switching).not.toContain("Mapping / Live");
      expect(switching).not.toContain("Open Runtime Export");
      expect(switching).not.toContain("Start Calibration");
    }
  });

  it("keeps shared selection, outputs and tracking available with the 3D preview hidden", () => {
    const markup = renderToStaticMarkup(createElement(OverviewPage, {
      ...overviewProps(), providesPhysiology: false, providesChannel: false,
      physiologyStatus: { available: false } as PhysiologyStatus, channelStatus: null,
      selectionStatus: {
        selectedModelId: "sky", displayedModelId: "sky", displayedKind: "3d",
        warningMessage: null, previewVisible: false
      }
    }));
    expect(markup).toContain("Character &amp; Model");
    expect(markup).toContain("Outputs");
    expect(markup).toContain("Input Source");
    expect(markup).toContain("3D Preview");
    expect(markup).toContain("Hidden");
    expect(markup).toContain("Open Stage");
    expect(markup).toMatch(/Browser Source.*transparent.*2D/i);
    expect(markup).not.toContain("Mapping / Live");
    expect(markup).not.toContain("Open Runtime Export");
  });

  it("keeps shared operations available while the drive is unknown", () => {
    const markup = renderToStaticMarkup(createElement(OverviewPage, {
      ...overviewProps(), providesPhysiology: false, providesChannel: false,
      physiologyStatus: null, channelStatus: null
    }));
    expect(markup).toContain("Character &amp; Model");
    expect(markup).toContain("Outputs");
    expect(markup).toContain("Open Runtime Export");
    expect(markup).not.toContain("Connect Input");
    expect(markup).not.toContain("Start Calibration");
    const live = renderToStaticMarkup(createElement(LiveControllerPage, {
      ...liveControllerProps(), drivenByPhysiology: null
    }));
    expect(live).toContain("Center Model");
    expect(live).not.toContain("Look Forward");
    expect(live).not.toContain("Toggle Stage Motion");
  });

  it("renders Model / Physiology / Channel cards on the Autonomous Host", () => {
    const markup = renderToStaticMarkup(
      createElement(OverviewPage, {
        ...overviewProps(),
        providesPhysiology: true,
        providesChannel: true,
        physiologyStatus: { status: "ready" } as unknown as PhysiologyStatus,
        channelStatus: {
          connection: { kind: "open" },
          activeOverlays: []
        } as unknown as RuntimePlayerControlChannelStatus
      })
    );

    expect(markup).toContain("Model");
    expect(markup).toContain("Physiology");
    expect(markup).toContain("Channel");
    expect(markup).toContain("Open Physiology");
    expect(markup).toContain("Open Channel");
    expect(markup).toContain("Character &amp; Model");
    expect(markup).toContain("Outputs");
    expect(markup).toContain("Open Runtime Export");
    // The tracking-only Input panels are absent.
    expect(markup).not.toContain("Input Source");
    expect(markup).not.toContain("Connect Input");
  });

  it("keeps the tracking controls alongside the shared Stage panels on the Tracking Host", () => {
    const markup = renderToStaticMarkup(
      createElement(OverviewPage, {
        ...overviewProps(),
        providesPhysiology: false,
        providesChannel: false,
        physiologyStatus: { available: false } as PhysiologyStatus,
        channelStatus: null
      })
    );

    expect(markup).toContain("Input Source");
    expect(markup).toContain("Input Profile");
    expect(markup).toContain("Character &amp; Model");
    expect(markup).toContain("Outputs");
    expect(markup).toContain("Open Runtime Export");
    expect(markup).not.toContain("Open Channel");
  });
});

function inputPageProps() {
  return {
    inputStatus: null,
    profileStatus: null,
    receivePortInput: "49983",
    iphoneHostInput: "",
    inputBusy: false,
    calibrationName: "Profile",
    lookForwardAvailable: false,
    onReceivePortInputChange: noop,
    onIphoneHostInputChange: noop,
    onConnectInput: noop,
    onDisconnectInput: noop,
    onLookForward: noop,
    onSetActiveProfile: noop,
    onUseTemporaryDefaults: noop,
    onStartCalibration: noop,
    onCancelCalibration: noop,
    onRecordCalibrationSample: noop,
    onAdvanceCalibrationPrompt: noop,
    onFinishCalibration: noop,
    onCalibrationNameChange: noop
  };
}

function mappingPageProps() {
  return {
    runtimeExportStatus: null,
    inputStatus: null,
    profileStatus: null,
    mappingStatus: null,
    onOpenRuntimeExport: noop,
    onConnectInput: noop,
    onStartCalibration: noop,
    onResetToAutoMap: noop,
    onRetryProfileSave: noop,
    onUpdateSlot: noop,
    onSetVowelLipsyncEnabled: noop
  };
}

function liveControllerProps() {
  return {
    variantStatus: null,
    runtimeExportStatus: null,
    inputStatus: null,
    browserSourceStatus: null,
    stageState: null,
    lookForwardAvailable: false,
    onSelectSingleVariant: noop,
    onToggleMultiVariant: noop,
    onResetVariants: noop,
    onLookForward: noop,
    onCenterModel: noop,
    onUpdateStageMotionSettings: noop,
    stagePngCaptureBusy: false,
    onCaptureStagePng: noop,
    onOpenStagePngCaptureFolder: noop,
    onOpenPhysiology: vi.fn()
  };
}

function overviewProps() {
  return {
    characters: {
      read: vi.fn(), register: vi.fn(), select: vi.fn(), retry: vi.fn(), onStatusChanged: vi.fn()
    },
    outputs: {
      getStatus: vi.fn(), setEnabled: vi.fn(), setFrame: vi.fn(), retryFrame: vi.fn(), retry: vi.fn(), onStatusChanged: vi.fn()
    },
    browserSourceStatus: null,
    runtimeExportStatus: null,
    inputStatus: null,
    profileStatus: null,
    mappingStatus: null,
    stageViewStatus: null,
    stageWindowStatus: "Checking",
    onOpenRuntimeExport: noop,
    onRetryRuntimeExportRestore: noop,
    onConnectInput: noop,
    onLookForward: noop,
    onStartCalibration: noop,
    onUseTemporaryDefaults: noop,
    onSelectPage: noop,
    inputBusy: false,
    lookForwardAvailable: false
  };
}
