import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { RefreshCcw } from "lucide-react";

import {
  ErrorNotice,
  FeedbackNotice,
  IconTextButton,
  type ControlFeedbackTone
} from "./control-window-components";
import {
  copyBrowserSourceUrlFromStatus
} from "./browser-source-control-actions";
import {
  getInputStatusPillLabel,
  getInputStatusPillTone,
  getLiveReadinessLabel,
  getProfileStatusLabel,
  getProfileTone,
  getRuntimeExportLoadedLabel,
  getRuntimeExportTone,
  pendingStatusLabel
} from "./control-window-formatters";
import {
  ControlWindowShell,
  isThreeDPage,
  type ControlWindowPage
} from "./control-window-shell";
import {
  InputDiagnosticsPanel,
  type InputDiagnosticsCopyState
} from "./input-diagnostics-panel";
import { InputPage } from "./input-page";
import { DynamicsTunePage } from "./dynamics-tune-page";
import { PhysiologyPage } from "./physiology-page";
import { ChannelPage } from "./channel-page";
import { LiveControllerPage } from "./live-controller-page";
import { MappingPage } from "./mapping-page";
import { OverviewPage } from "./overview-page";
import { PerformanceDiagnosticsPage } from "./performance-diagnostics-page";
import { StagePage } from "./stage-page";
import { ThreeDPreviewPanel } from "./three-d-preview-panel";
import { ThreeDCalibrationStatus } from "./three-d-calibration-status";
import { StageSettingsWarning, subscribeStageSettingsWarning } from "./stage-settings-warning";
import type { CharacterSelectionStatus } from "../preload/character-bridge-contract";
import type {
  RuntimePlayerDynamicsTuningActionResult,
  RuntimePlayerDynamicsTuningGroupUpdateRequest,
  RuntimePlayerDynamicsTuningStatus
} from "../preload/dynamics-tuning-bridge-contract";
import type {
  PhysiologyActionResult,
  PhysiologySectionResetRequest,
  PhysiologyStagePresenceEnabledRequest,
  PhysiologyStatus,
  PhysiologyToneUpdateRequest
} from "../preload/physiology-bridge-contract";
import type {
  RuntimePlayerControlChannelActionResult,
  RuntimePlayerControlChannelStatus
} from "../preload/channel-bridge-contract";
import type {
  RuntimePlayerInputDiagnosticsSnapshot,
  RuntimePlayerInputStatus
} from "../preload/input-bridge-contract";
import type {
  RuntimePlayerInputProfileActionResult,
  RuntimePlayerInputProfileStartCalibrationRequest,
  RuntimePlayerInputProfileStatus
} from "../preload/input-profile-bridge-contract";
import type {
  RuntimePlayerMappingActionResult,
  RuntimePlayerMappingSlotUpdateRequest,
  RuntimePlayerMappingStatus
} from "../preload/model-mapping-bridge-contract";
import type {
  RuntimePlayerBrowserSourceStatus
} from "../preload/browser-source-status-contract";
import type {
  RuntimePlayerStageRenderMetricsSnapshot
} from "../preload/performance-diagnostics-contract";
import type {
  RuntimePlayerApi,
  RuntimePlayerStageStateSnapshot,
  RuntimePlayerStageViewActionResult,
  RuntimePlayerStageViewStatus,
  RuntimePlayerStartupStatus
} from "../preload/runtime-player-bridge-contract";
import type {
  RuntimeExportOpenDirectoryResult,
  RuntimeExportRestoreLastDirectoryResult,
  RuntimeExportStatus
} from "../preload/runtime-export-bridge-contract";
import type {
  RuntimePlayerVariantActionResult,
  RuntimePlayerVariantControllerStatus
} from "../preload/runtime-variant-bridge-contract";

type ControlFeedback = {
  readonly message: string;
  readonly tone: ControlFeedbackTone;
};

let runtimeExportStartupRestoreRequested = false;

export function ControlWindowApp(): ReactElement {
  const [activePage, setActivePage] =
    useState<ControlWindowPage>("overview");
  const [selectionStatus, setSelectionStatus] = useState<CharacterSelectionStatus | null>(null);
  const [selectionWarning, setSelectionWarning] = useState<string | null>(null);
  const threeD = selectionStatus?.displayedKind === "3d";
  const visiblePage = threeD && !isThreeDPage(activePage) ? "overview" : activePage;
  const [startupStatus, setStartupStatus] =
    useState<RuntimePlayerStartupStatus | null>(null);
  const [runtimeExportStatus, setRuntimeExportStatus] =
    useState<RuntimeExportStatus | null>(null);
  const [inputStatus, setInputStatus] =
    useState<RuntimePlayerInputStatus | null>(null);
  const [inputDiagnostics, setInputDiagnostics] =
    useState<RuntimePlayerInputDiagnosticsSnapshot | null>(null);
  const [inputProfileStatus, setInputProfileStatus] =
    useState<RuntimePlayerInputProfileStatus | null>(null);
  const profileVersion = useRef(0);
  const calibrationSession = useRef<string | undefined>(undefined);
  const [mappingStatus, setMappingStatus] =
    useState<RuntimePlayerMappingStatus | null>(null);
  const [dynamicsTuningStatus, setDynamicsTuningStatus] =
    useState<RuntimePlayerDynamicsTuningStatus | null>(null);
  const [physiologyStatus, setPhysiologyStatus] =
    useState<PhysiologyStatus | null>(null);
  const [availabilityFailed, setAvailabilityFailed] = useState(false);
  const retryAvailability = useRef<(() => void) | null>(null);
  const [channelStatus, setChannelStatus] =
    useState<RuntimePlayerControlChannelStatus | null>(null);
  const [variantStatus, setVariantStatus] =
    useState<RuntimePlayerVariantControllerStatus | null>(null);
  const [stageViewStatus, setStageViewStatus] =
    useState<RuntimePlayerStageViewStatus | null>(null);
  const [stageState, setStageState] =
    useState<RuntimePlayerStageStateSnapshot | null>(null);
  const [nativeStageRenderMetrics, setNativeStageRenderMetrics] =
    useState<RuntimePlayerStageRenderMetricsSnapshot | null>(null);
  const [browserSourceStatus, setBrowserSourceStatus] =
    useState<RuntimePlayerBrowserSourceStatus | null>(null);
  const [feedback, setFeedback] = useState<ControlFeedback | null>(null);
  const [receivePortInput, setReceivePortInput] = useState("49983");
  const [iphoneHostInput, setIphoneHostInput] = useState("");
  const [calibrationName, setCalibrationName] =
    useState("iFacialMocap Profile");
  const [inputBusy, setInputBusy] = useState(false);
  const [stagePngCaptureBusy, setStagePngCaptureBusy] = useState(false);
  const [diagnosticsExpanded, setDiagnosticsExpanded] = useState(false);
  const [copyDiagnosticsState, setCopyDiagnosticsState] =
    useState<InputDiagnosticsCopyState>("idle");

  function openOverview(): void {
    setActivePage("overview");
    window.scrollTo(0, 0);
  }

  useEffect(() => subscribeStageSettingsWarning(
    window.runtimePlayer.characters, setSelectionWarning, setSelectionStatus
  ), []);
  useEffect(() => {
    if (selectionStatus?.loading) setFeedback(null);
  }, [selectionStatus?.loading]);

  useEffect(() => {
    let active = true;
    let startupRestoreTimer: number | null = null;

    const scheduleStartupRestore = (): void => {
      if (
        runtimeExportStartupRestoreRequested ||
        startupRestoreTimer !== null
      ) {
        return;
      }

      startupRestoreTimer = window.setTimeout(() => {
        if (!active || runtimeExportStartupRestoreRequested) {
          return;
        }

        runtimeExportStartupRestoreRequested = true;
        void window.runtimePlayer.runtimeExport
          .restoreLastDirectory({ reason: "startup" })
          .then((result) => {
            if (!active || result.result === "superseded") {
              return;
            }

            if (result.result !== "not-configured") {
              setRuntimeExportStatus(result.runtimeExport);
              setFeedback(createRuntimeExportRestoreFeedback(result));
            }
          })
          .catch((error) => {
            if (active) {
              setFeedback({
                message: getErrorMessage(error),
                tone: "error"
              });
            }
          });
      }, 0);
    };

    window.runtimePlayer.getStartupStatus().then((status) => {
      if (active) {
        setStartupStatus(status);
      }
    });
    window.runtimePlayer.runtimeExport.getStatus().then((status) => {
      if (active) {
        setRuntimeExportStatus(status);
        scheduleStartupRestore();
      }
    });
    window.runtimePlayer.stageView.getStatus().then((status) => {
      if (active) {
        setStageViewStatus(status);
      }
    });
    window.runtimePlayer.stageView.getState().then((status) => {
      if (active) {
        setStageState(status);
        setStageViewStatus(status.stageView.renderStatus);
      }
    });
    window.runtimePlayer.stageView.getRenderMetrics().then((metrics) => {
      if (active) {
        setNativeStageRenderMetrics(metrics);
      }
    });
    const unsubscribeDynamicsTuning =
      connectControlWindowDynamicsTuningStatusBridge({
        runtimePlayer: window.runtimePlayer,
        isActive: () => active,
        onStatus: setDynamicsTuningStatus
      });
    const physiology =
      connectControlWindowPhysiologyStatusBridge({
        runtimePlayer: window.runtimePlayer,
        onStatus(status) {
          setAvailabilityFailed(false);
          setPhysiologyStatus(status);
        },
        onError: () => setAvailabilityFailed(true)
      });
    retryAvailability.current = physiology.retry;
    const unsubscribeChannel =
      connectControlWindowChannelStatusBridge({
        runtimePlayer: window.runtimePlayer,
        isActive: () => active,
        onStatus: setChannelStatus
      });
    window.runtimePlayer.variants.getStatus().then((status) => {
      if (active) {
        setVariantStatus(status);
      }
    });
    window.runtimePlayer.browserSource.getStatus().then((status) => {
      if (active) {
        setBrowserSourceStatus(status);
      }
    });

    const unsubscribeRuntimeExport =
      window.runtimePlayer.runtimeExport.onStatusChanged((status) => {
        if (active) {
          // A selection from the shared list also replaces the previous export.
          if (status.status === "loading") setFeedback(null);
          setRuntimeExportStatus(status);
        }
      });
    const unsubscribeStageView =
      window.runtimePlayer.stageView.onStatusChanged((status) => {
        if (active) {
          setStageViewStatus(status);
        }
      });
    const unsubscribeStageState =
      window.runtimePlayer.stageView.onStateChanged((status) => {
        if (active) {
          setStageState(status);
          setStageViewStatus(status.stageView.renderStatus);
        }
      });
    const unsubscribeStageRenderMetrics =
      window.runtimePlayer.stageView.onRenderMetricsChanged((metrics) => {
        if (active) {
          setNativeStageRenderMetrics(metrics);
        }
      });
    const unsubscribeVariants =
      window.runtimePlayer.variants.onStatusChanged((status) => {
        if (active) {
          setVariantStatus(status);
        }
      });
    const unsubscribeBrowserSource =
      window.runtimePlayer.browserSource.onStatusChanged((status) => {
        if (active) {
          setBrowserSourceStatus(status);
        }
      });

    return () => {
      active = false;
      if (startupRestoreTimer !== null) {
        window.clearTimeout(startupRestoreTimer);
      }
      unsubscribeRuntimeExport();
      unsubscribeStageView();
      unsubscribeStageState();
      unsubscribeStageRenderMetrics();
      unsubscribeDynamicsTuning();
      retryAvailability.current = null;
      physiology.dispose();
      unsubscribeChannel();
      unsubscribeVariants();
      unsubscribeBrowserSource();
    };
  }, []);

  const physiologyAvailable = physiologyStatus?.available;
  useEffect(() => connectControlWindowTrackingBridge({
    runtimePlayer: window.runtimePlayer,
    physiologyAvailable,
    onInput(status, initial) {
      setInputStatus(status);
      setInputDiagnostics(status.diagnostics);
      if (initial) {
        setReceivePortInput(String(status.receivePort));
        setIphoneHostInput(status.iphoneHost ?? "");
      }
    },
    onDiagnostics: setInputDiagnostics,
    onProfile(status) {
      profileVersion.current++;
      setInputProfileStatus(status);
      if (status.calibration && status.calibration.sessionId !== calibrationSession.current) {
        setCalibrationName(status.calibration.displayName);
      }
      calibrationSession.current = status.calibration?.sessionId;
    },
    onMapping: setMappingStatus,
    onError: (error) => setFeedback({ tone: "error", message: getErrorMessage(error) })
  }), [physiologyAvailable]);

  async function runStageAction(
    action: () => Promise<RuntimePlayerStageViewActionResult>
  ): Promise<void> {
    try {
      const result = await action();
      setStageState(result.status);
      setStageViewStatus(result.status.stageView.renderStatus);
      setFeedback({
        message: result.message,
        tone: result.result === "ok" ? "success" : "error"
      });
    } catch (error) {
      setFeedback({
        message: getErrorMessage(error),
        tone: "error"
      });
    }
  }

  async function captureStagePng(): Promise<void> {
    setStagePngCaptureBusy(true);

    try {
      const result = await window.runtimePlayer.stagePngCapture.capturePng();
      setFeedback({
        message: result.message,
        tone: result.result === "ok" ? "success" : "error"
      });
    } catch (error) {
      setFeedback({
        message: getErrorMessage(error),
        tone: "error"
      });
    } finally {
      setStagePngCaptureBusy(false);
    }
  }

  async function openStagePngCaptureFolder(): Promise<void> {
    try {
      const result = await window.runtimePlayer.stagePngCapture.openFolder();
      setFeedback({
        message: result.message,
        tone: result.result === "ok" ? "success" : "error"
      });
    } catch (error) {
      setFeedback({
        message: getErrorMessage(error),
        tone: "error"
      });
    }
  }

  async function openRuntimeExportDirectory(): Promise<void> {
    const result = await window.runtimePlayer.runtimeExport.openDirectory();

    if (result.result !== "superseded") {
      setFeedback(createRuntimeExportFeedback(result));
    }
  }

  async function retryRuntimeExportRestore(): Promise<void> {
    const result = await window.runtimePlayer.runtimeExport.restoreLastDirectory({
      reason: "retry"
    });

    if (result.result === "superseded") {
      return;
    }

    if (result.result !== "not-configured") {
      setRuntimeExportStatus(result.runtimeExport);
    }

    setFeedback(createRuntimeExportRestoreFeedback(result));
  }

  async function connectInputSource(): Promise<void> {
    const receivePort = parseReceivePortInput(receivePortInput);

    if (receivePort === null) {
      setFeedback({
        message: "Receive port must be an integer from 1 to 65535.",
        tone: "error"
      });
      return;
    }

    setInputBusy(true);
    setFeedback(null);

    try {
      const status = await window.runtimePlayer.input.connect({
        receivePort,
        iphoneHost: iphoneHostInput.trim()
      });
      setInputStatus(status);
      setInputDiagnostics(status.diagnostics);
      setFeedback({
        message: getInputConnectFeedback(status),
        tone: status.connectionState === "error" ? "error" : "success"
      });
    } catch (error) {
      setFeedback({
        message: getErrorMessage(error),
        tone: "error"
      });
    } finally {
      setInputBusy(false);
    }
  }

  async function disconnectInputSource(): Promise<void> {
    setInputBusy(true);
    setFeedback(null);

    try {
      const status = await window.runtimePlayer.input.disconnect();
      setInputStatus(status);
      setInputDiagnostics(status.diagnostics);
      setFeedback({
        message: "Input receiver stopped.",
        tone: "neutral"
      });
    } catch (error) {
      setFeedback({
        message: getErrorMessage(error),
        tone: "error"
      });
    } finally {
      setInputBusy(false);
    }
  }

  async function copyInputDiagnostics(): Promise<void> {
    try {
      const payload = await window.runtimePlayer.input.copyDiagnostics();
      await writeClipboardText(JSON.stringify(payload, null, 2));
      setCopyDiagnosticsState("copied");
      setFeedback({
        message: "Input diagnostics copied.",
        tone: "success"
      });
    } catch (error) {
      setCopyDiagnosticsState("error");
      setFeedback({
        message: getErrorMessage(error),
        tone: "error"
      });
    }
  }

  async function copyBrowserSourceUrl(): Promise<void> {
    try {
      setFeedback(
        await copyBrowserSourceUrlFromStatus({
          status: browserSourceStatus,
          writeText: writeClipboardText
        })
      );
    } catch (error) {
      setFeedback({
        message: getErrorMessage(error),
        tone: "error"
      });
    }
  }

  async function copyPerformanceDiagnosticsReport(
    reportText: string
  ): Promise<void> {
    try {
      await writeClipboardText(reportText);
      setFeedback({
        message: "Performance diagnostics report copied.",
        tone: "success"
      });
    } catch (error) {
      setFeedback({
        message: getErrorMessage(error),
        tone: "error"
      });
    }
  }

  async function runInputProfileAction(
    action: () => Promise<RuntimePlayerInputProfileActionResult>
  ): Promise<void> {
    const version = profileVersion.current;
    try {
      const result = await action();
      if (result.superseded) return;
      if (version === profileVersion.current) setInputProfileStatus(result.status);
      setFeedback({
        message: result.message,
        tone: result.result === "ok" ? "success" : "error"
      });
    } catch (error) {
      setFeedback({
        message: getErrorMessage(error),
        tone: "error"
      });
    }
  }

  async function runMappingAction(
    action: () => Promise<RuntimePlayerMappingActionResult>
  ): Promise<void> {
    try {
      const result = await action();
      setMappingStatus(result.status);
      setFeedback({
        message: result.message,
        tone: result.result === "ok" ? "success" : "error"
      });
    } catch (error) {
      setFeedback({
        message: getErrorMessage(error),
        tone: "error"
      });
    }
  }

  async function runDynamicsTuneAction(
    action: () => Promise<RuntimePlayerDynamicsTuningActionResult>
  ): Promise<void> {
    try {
      const result = await action();
      setDynamicsTuningStatus(result.status);
      setFeedback({
        message: result.message,
        tone: result.result === "ok" ? "success" : "error"
      });
    } catch (error) {
      setFeedback({
        message: getErrorMessage(error),
        tone: "error"
      });
    }
  }

  async function runPhysiologyAction(
    action: () => Promise<PhysiologyActionResult>
  ): Promise<void> {
    try {
      const result = await action();
      setPhysiologyStatus(result.status);
      setFeedback({
        message: result.message,
        tone: result.result === "ok" ? "success" : "error"
      });
    } catch (error) {
      setFeedback({
        message: getErrorMessage(error),
        tone: "error"
      });
    }
  }

  async function runChannelAction(
    action: () => Promise<RuntimePlayerControlChannelActionResult>
  ): Promise<void> {
    try {
      const result = await action();
      setChannelStatus(result.status);
      setFeedback({
        message: result.message,
        tone: result.result === "ok" ? "success" : "error"
      });
    } catch (error) {
      setFeedback({
        message: getErrorMessage(error),
        tone: "error"
      });
    }
  }

  async function copyChannelUrl(): Promise<void> {
    const endpointUrl = channelStatus?.endpointUrl ?? null;

    if (endpointUrl === null) {
      setFeedback({
        message: "Open the channel to get a Channel URL to copy.",
        tone: "error"
      });
      return;
    }

    try {
      await writeClipboardText(endpointUrl);
      setFeedback({
        message: "Channel URL copied.",
        tone: "success"
      });
    } catch (error) {
      setFeedback({
        message: getErrorMessage(error),
        tone: "error"
      });
    }
  }

  async function runVariantAction(
    action: () => Promise<RuntimePlayerVariantActionResult>
  ): Promise<void> {
    try {
      const result = await action();
      setVariantStatus(result.status);
      setFeedback({
        message: result.message,
        tone: result.result === "ok" ? "success" : "error"
      });
    } catch (error) {
      setFeedback({
        message: getErrorMessage(error),
        tone: "error"
      });
    }
  }

  const stageWindowStatus =
    stageState?.stageWindow.windowState === "created"
      ? "Open"
      : startupStatus?.stage.windowState === "created"
        ? "Created"
        : "Checking";
  const runtimeExportLabel = selectionStatus?.loading ? "Loading model" :
    threeD ? "3D model on Stage" : runtimeExportStatus?.statusLabel ?? pendingStatusLabel;
  const runtimeExportLoadedLabel =
    getRuntimeExportLoadedLabel(runtimeExportStatus);
  const calibration = inputProfileStatus?.threeDCalibration;
  const lookForwardAvailable = !selectionStatus?.loading &&
    (calibration?.canLookForward ?? (!threeD && inputDiagnostics?.trackingFrame !== undefined));
  // DATA: subsystem-availability markers (both are autonomous-host専有). The
  // Autonomous Host drives the body from physiology + channel, so its tracking
  // surfaces show品位ある空状態 and its header reads「Drive: Physiology」— never a
  // role query (C4 §3/§4).
  const providesPhysiology = physiologyStatus?.available === true;
  const providesChannel = channelStatus?.available === true;
  const drivenByPhysiology = providesPhysiology;
  const page = renderActivePage({
    activePage: visiblePage,
    selectionStatus,
    runtimeExportStatus,
    inputStatus,
    inputProfileStatus,
    mappingStatus,
    dynamicsTuningStatus,
    physiologyStatus,
    channelStatus,
    providesPhysiology,
    providesChannel,
    drivenByPhysiology,
    variantStatus,
    stageViewStatus,
    stageState,
    nativeStageRenderMetrics,
    browserSourceStatus,
    stageWindowStatus,
    receivePortInput,
    iphoneHostInput,
    inputBusy,
    stagePngCaptureBusy,
    calibrationName,
    lookForwardAvailable,
    setReceivePortInput,
    setIphoneHostInput,
    setCalibrationName,
    setActivePage,
    openOverview,
    openRuntimeExportDirectory,
    retryRuntimeExportRestore,
    connectInputSource,
    disconnectInputSource,
    copyBrowserSourceUrl,
    copyChannelUrl,
    copyPerformanceDiagnosticsReport,
    captureStagePng,
    openStagePngCaptureFolder,
    runInputProfileAction,
    runMappingAction,
    runDynamicsTuneAction,
    runPhysiologyAction,
    runChannelAction,
    runVariantAction,
    runStageAction
  });

  return (
    <ControlWindowShell
      activePage={visiblePage}
      selectionStatus={selectionStatus}
      hasTracking={physiologyAvailable === false}
      role={startupStatus?.role ?? null}
      runtimeExportLabel={runtimeExportLoadedLabel}
      runtimeExportTone={getRuntimeExportTone(runtimeExportStatus)}
      inputLabel={availabilityFailed ? "Input unknown" : getControlWindowHeaderInputLabel({
        drivenByPhysiology,
        inputStatus
      })}
      inputTone={getControlWindowHeaderInputTone({
        drivenByPhysiology,
        inputStatus
      })}
      profileLabel={getProfileStatusLabel(inputProfileStatus)}
      profileTone={getProfileTone(inputProfileStatus)}
      liveLabel={threeD ? getThreeDLiveLabel(inputProfileStatus) : getLiveReadinessLabel({
        runtimeExportStatus,
        inputStatus,
        profileStatus: inputProfileStatus,
        mappingStatus
      })}
      onSelectPage={setActivePage}
      onOpenRuntimeExport={() => void openRuntimeExportDirectory()}
      onLookForward={() =>
        void runInputProfileAction(() =>
          window.runtimePlayer.inputProfile.lookForward()
        )
      }
      onFocusStage={() =>
        void runStageAction(() => window.runtimePlayer.stageView.focusStage())
      }
      lookForwardDisabled={!lookForwardAvailable}
      runtimeExportBusy={runtimeExportStatus?.status === "loading"}
    >
      {physiologyStatus === null && (availabilityFailed ? (
        <div className="grid justify-items-start gap-2">
          <ErrorNotice title="Could not check which input controls are available." details={[]} />
          <IconTextButton
            icon={RefreshCcw}
            label="Retry Input Check"
            variant="secondary"
            onClick={() => {
              setAvailabilityFailed(false);
              retryAvailability.current?.();
            }}
          />
        </div>
      ) : (
        <p role="status" className="text-sm text-neutral-300">Checking input availability</p>
      ))}
      {visiblePage !== "overview" && (
        <StageSettingsWarning warning={selectionWarning} onOpenOverview={openOverview} />
      )}
      {page}

      {!threeD && physiologyAvailable === false && shouldRenderInputDiagnosticsPanel(visiblePage) ? (
        <InputDiagnosticsPanel
          status={inputStatus}
          diagnostics={inputDiagnostics}
          expanded={diagnosticsExpanded}
          copyState={copyDiagnosticsState}
          onToggleExpanded={() => setDiagnosticsExpanded((value) => !value)}
          onCopyDiagnostics={() => void copyInputDiagnostics()}
        />
      ) : null}

      <FeedbackNotice
        message={feedback?.message ?? `${runtimeExportLabel}.`}
        tone={feedback?.tone ?? "neutral"}
      />
    </ControlWindowShell>
  );
}

function getThreeDLiveLabel(profile: RuntimePlayerInputProfileStatus | null): string {
  const calibration = profile?.threeDCalibration;
  if (!calibration || calibration.phase === "loading") return "Checking";
  if (calibration.phase === "calibrating") return "Calibrating";
  if (calibration.tracking !== "tracked") return "Waiting for tracking";
  return calibration.valid ? "Tracking" : "Needs 3D calibration";
}

// Tracking handlers only exist when the physiology subsystem is absent.
// Wait for the availability snapshot instead of inferring a role during startup.
export function connectControlWindowTrackingBridge(input: {
  readonly runtimePlayer: Pick<RuntimePlayerApi, "input" | "inputProfile" | "modelMapping">;
  readonly physiologyAvailable: boolean | undefined;
  readonly onInput: (status: RuntimePlayerInputStatus, initial: boolean) => void;
  readonly onDiagnostics: (diagnostics: RuntimePlayerInputDiagnosticsSnapshot) => void;
  readonly onProfile: (status: RuntimePlayerInputProfileStatus) => void;
  readonly onMapping: (status: RuntimePlayerMappingStatus) => void;
  readonly onError: (error: unknown) => void;
}): (() => void) | undefined {
  if (input.physiologyAvailable !== false) return;
  const { input: tracking, inputProfile, modelMapping } = input.runtimePlayer;
  let active = true;
  function watch<T>(
    read: () => Promise<T>,
    subscribe: (receive: (value: T) => void) => () => void,
    receive: (value: T, initial: boolean) => void
  ) {
    let notified = false;
    const unsubscribe = subscribe((value) => {
      const initial = !notified;
      notified = true;
      if (active) receive(value, initial);
    });
    void read().then(
      (value) => {
        if (active && !notified) {
          notified = true;
          receive(value, true);
        }
      },
      (error) => { if (active && !notified) input.onError(error); }
    );
    return unsubscribe;
  }
  const subscriptions = [
    watch(tracking.getStatus, tracking.onStatusChanged, input.onInput),
    watch(tracking.getDiagnostics, tracking.onDiagnosticsChanged, input.onDiagnostics),
    watch(inputProfile.getStatus, inputProfile.onStatusChanged, input.onProfile),
    watch(modelMapping.getStatus, modelMapping.onStatusChanged, input.onMapping)
  ];
  return () => {
    active = false;
    for (const unsubscribe of subscriptions) unsubscribe();
  };
}

export function shouldRenderInputDiagnosticsPanel(
  activePage: ControlWindowPage
): boolean {
  return (
    activePage !== "live-controller" &&
    activePage !== "dynamics-tune" &&
    activePage !== "physiology" &&
    activePage !== "channel" &&
    activePage !== "performance-diagnostics"
  );
}

/**
 * Header `Input:` pill label (C4 degraded解消, UX §3). The Autonomous Host has no
 * tracking input, so its header reads「Drive: Physiology」instead of the near-lie
 * "Disconnected". DATA-driven (`drivenByPhysiology`), never a role query; the
 * Tracking Host keeps its existing input-status label (no退行).
 */
export function getControlWindowHeaderInputLabel(input: {
  readonly drivenByPhysiology: boolean;
  readonly inputStatus: RuntimePlayerInputStatus | null;
}): string {
  return input.drivenByPhysiology
    ? "Drive: Physiology"
    : getInputStatusPillLabel(input.inputStatus);
}

export function getControlWindowHeaderInputTone(input: {
  readonly drivenByPhysiology: boolean;
  readonly inputStatus: RuntimePlayerInputStatus | null;
}): "amber" | "teal" | "red" {
  return input.drivenByPhysiology
    ? "teal"
    : getInputStatusPillTone(input.inputStatus);
}

export function connectControlWindowChannelStatusBridge(input: {
  readonly runtimePlayer: Pick<RuntimePlayerApi, "channel">;
  readonly isActive: () => boolean;
  readonly onStatus: (status: RuntimePlayerControlChannelStatus) => void;
}): () => void {
  input.runtimePlayer.channel.getStatus().then((status) => {
    if (input.isActive()) {
      input.onStatus(status);
    }
  });

  return input.runtimePlayer.channel.onStatusChanged((status) => {
    if (input.isActive()) {
      input.onStatus(status);
    }
  });
}

export function renderControlWindowChannelRoute(input: {
  readonly channelStatus: RuntimePlayerControlChannelStatus | null;
  readonly runChannelAction: (
    action: () => Promise<RuntimePlayerControlChannelActionResult>
  ) => Promise<void>;
  readonly onCopyChannelUrl: () => void;
}): ReactElement {
  return (
    <ChannelPage
      channelStatus={input.channelStatus}
      onOpenChannel={() =>
        void input.runChannelAction(() =>
          window.runtimePlayer.channel.openChannel()
        )
      }
      onCloseChannel={() =>
        void input.runChannelAction(() =>
          window.runtimePlayer.channel.closeChannel()
        )
      }
      onCopyChannelUrl={input.onCopyChannelUrl}
    />
  );
}

export function connectControlWindowPhysiologyStatusBridge(input: {
  readonly runtimePlayer: {
    readonly physiology: Pick<RuntimePlayerApi["physiology"], "getStatus" | "onStatusChanged">;
  };
  readonly onStatus: (status: PhysiologyStatus) => void;
  readonly onError: () => void;
}) {
  // A notification can establish the drive while a read is delayed. Never
  // let the older reply re-enable tracking or reinstate a dismissed error.
  let version = 0;
  let active = true;
  const { physiology } = input.runtimePlayer;
  const unsubscribe = physiology.onStatusChanged((status) => {
    ++version;
    if (active) input.onStatus(status);
  });
  function retry() {
    if (!active) return;
    const request = ++version;
    void physiology.getStatus().then(
      (status) => { if (active && request === version) input.onStatus(status); },
      () => { if (active && request === version) input.onError(); }
    );
  }
  retry();
  return {
    retry,
    dispose() {
      active = false;
      unsubscribe();
    }
  };
}

export function renderControlWindowPhysiologyRoute(input: {
  readonly physiologyStatus: PhysiologyStatus | null;
  readonly runPhysiologyAction: (
    action: () => Promise<PhysiologyActionResult>
  ) => Promise<void>;
}): ReactElement {
  return (
    <PhysiologyPage
      physiologyStatus={input.physiologyStatus}
      onUpdateTone={(request: PhysiologyToneUpdateRequest) =>
        void input.runPhysiologyAction(() =>
          window.runtimePlayer.physiology.updateTone(request)
        )
      }
      onSetStagePresenceEnabled={(
        request: PhysiologyStagePresenceEnabledRequest
      ) =>
        void input.runPhysiologyAction(() =>
          window.runtimePlayer.physiology.setStagePresenceEnabled(request)
        )
      }
      onResetSection={(request: PhysiologySectionResetRequest) =>
        void input.runPhysiologyAction(() =>
          window.runtimePlayer.physiology.resetSection(request)
        )
      }
      onRetryProfileSave={() =>
        void input.runPhysiologyAction(() =>
          window.runtimePlayer.physiology.retryProfileSave()
        )
      }
    />
  );
}

export function connectControlWindowDynamicsTuningStatusBridge(input: {
  readonly runtimePlayer: Pick<RuntimePlayerApi, "dynamicsTuning">;
  readonly isActive: () => boolean;
  readonly onStatus: (status: RuntimePlayerDynamicsTuningStatus) => void;
}): () => void {
  input.runtimePlayer.dynamicsTuning.getStatus().then((status) => {
    if (input.isActive()) {
      input.onStatus(status);
    }
  });

  return input.runtimePlayer.dynamicsTuning.onStatusChanged((status) => {
    if (input.isActive()) {
      input.onStatus(status);
    }
  });
}

export function renderControlWindowDynamicsTuneRoute(input: {
  readonly dynamicsTuningStatus: RuntimePlayerDynamicsTuningStatus | null;
  readonly runDynamicsTuneAction: (
    action: () => Promise<RuntimePlayerDynamicsTuningActionResult>
  ) => Promise<void>;
}): ReactElement {
  return (
    <DynamicsTunePage
      dynamicsStatus={input.dynamicsTuningStatus}
      onUpdateGroup={(request: RuntimePlayerDynamicsTuningGroupUpdateRequest) =>
        void input.runDynamicsTuneAction(() =>
          window.runtimePlayer.dynamicsTuning.updateGroup(request)
        )
      }
      onResetGroup={(groupId) =>
        void input.runDynamicsTuneAction(() =>
          window.runtimePlayer.dynamicsTuning.resetGroup({ groupId })
        )
      }
      onRetryProfileSave={() =>
        void input.runDynamicsTuneAction(() =>
          window.runtimePlayer.dynamicsTuning.retryProfileSave()
        )
      }
    />
  );
}

function renderActivePage(input: {
  readonly activePage: ControlWindowPage;
  readonly selectionStatus: CharacterSelectionStatus | null;
  readonly runtimeExportStatus: RuntimeExportStatus | null;
  readonly inputStatus: RuntimePlayerInputStatus | null;
  readonly inputProfileStatus: RuntimePlayerInputProfileStatus | null;
  readonly mappingStatus: RuntimePlayerMappingStatus | null;
  readonly dynamicsTuningStatus: RuntimePlayerDynamicsTuningStatus | null;
  readonly physiologyStatus: PhysiologyStatus | null;
  readonly channelStatus: RuntimePlayerControlChannelStatus | null;
  readonly providesPhysiology: boolean;
  readonly providesChannel: boolean;
  readonly drivenByPhysiology: boolean;
  readonly variantStatus: RuntimePlayerVariantControllerStatus | null;
  readonly stageViewStatus: RuntimePlayerStageViewStatus | null;
  readonly stageState: RuntimePlayerStageStateSnapshot | null;
  readonly nativeStageRenderMetrics: RuntimePlayerStageRenderMetricsSnapshot | null;
  readonly browserSourceStatus: RuntimePlayerBrowserSourceStatus | null;
  readonly stageWindowStatus: string;
  readonly receivePortInput: string;
  readonly iphoneHostInput: string;
  readonly inputBusy: boolean;
  readonly stagePngCaptureBusy: boolean;
  readonly calibrationName: string;
  readonly lookForwardAvailable: boolean;
  readonly setReceivePortInput: (value: string) => void;
  readonly setIphoneHostInput: (value: string) => void;
  readonly setCalibrationName: (value: string) => void;
  readonly setActivePage: (page: ControlWindowPage) => void;
  readonly openOverview: () => void;
  readonly openRuntimeExportDirectory: () => Promise<void>;
  readonly retryRuntimeExportRestore: () => Promise<void>;
  readonly connectInputSource: () => Promise<void>;
  readonly disconnectInputSource: () => Promise<void>;
  readonly copyBrowserSourceUrl: () => Promise<void>;
  readonly copyChannelUrl: () => Promise<void>;
  readonly copyPerformanceDiagnosticsReport: (
    reportText: string
  ) => Promise<void>;
  readonly captureStagePng: () => Promise<void>;
  readonly openStagePngCaptureFolder: () => Promise<void>;
  readonly runInputProfileAction: (
    action: () => Promise<RuntimePlayerInputProfileActionResult>
  ) => Promise<void>;
  readonly runMappingAction: (
    action: () => Promise<RuntimePlayerMappingActionResult>
  ) => Promise<void>;
  readonly runDynamicsTuneAction: (
    action: () => Promise<RuntimePlayerDynamicsTuningActionResult>
  ) => Promise<void>;
  readonly runPhysiologyAction: (
    action: () => Promise<PhysiologyActionResult>
  ) => Promise<void>;
  readonly runChannelAction: (
    action: () => Promise<RuntimePlayerControlChannelActionResult>
  ) => Promise<void>;
  readonly runVariantAction: (
    action: () => Promise<RuntimePlayerVariantActionResult>
  ) => Promise<void>;
  readonly runStageAction: (
    action: () => Promise<RuntimePlayerStageViewActionResult>
  ) => Promise<void>;
}): ReactElement | null {
  // Unknown availability only blocks operations that require a specific drive.
  if (input.physiologyStatus === null && (
    input.activePage === "input" || input.activePage === "mapping" || input.activePage === "physiology"
  )) return null;
  const motionDrive = input.physiologyStatus === null ? null : input.drivenByPhysiology;
  if (input.selectionStatus?.loading && input.activePage !== "overview") {
    return <p role="status" className="text-sm text-neutral-300">Loading model</p>;
  }
  if (input.activePage === "live-controller") {
    if (input.selectionStatus?.displayedKind === "3d") {
      return (
        <section className="grid min-w-0 gap-4 lg:grid-cols-2">
          <ThreeDPreviewPanel selectionStatus={input.selectionStatus}
            onFocusStage={() => void input.runStageAction(() => window.runtimePlayer.stageView.focusStage())} />
          {input.inputProfileStatus?.threeDCalibration && (
            <ThreeDCalibrationStatus status={input.inputProfileStatus.threeDCalibration}
              disabled={!input.lookForwardAvailable}
              onLookForward={() => void input.runInputProfileAction(() => window.runtimePlayer.inputProfile.lookForward())} />
          )}
        </section>
      );
    }
    return (
      <LiveControllerPage
        variantStatus={input.variantStatus}
        runtimeExportStatus={input.runtimeExportStatus}
        inputStatus={input.inputStatus}
        browserSourceStatus={input.browserSourceStatus}
        stageState={input.stageState}
        lookForwardAvailable={input.lookForwardAvailable}
        drivenByPhysiology={motionDrive}
        stagePngCaptureBusy={input.stagePngCaptureBusy}
        onOpenPhysiology={() => input.setActivePage("physiology")}
        onSelectSingleVariant={(group, variantId) =>
          void input.runVariantAction(() =>
            window.runtimePlayer.variants.selectSingle({
              variantGroupId: group.variantGroupId,
              variantId
            })
          )
        }
        onToggleMultiVariant={(group, variantId, active) =>
          void input.runVariantAction(() =>
            window.runtimePlayer.variants.toggleMulti({
              variantGroupId: group.variantGroupId,
              variantId,
              active
            })
          )
        }
        onResetVariants={() =>
          void input.runVariantAction(() =>
            window.runtimePlayer.variants.resetToDefault()
          )
        }
        onLookForward={() =>
          void input.runInputProfileAction(() =>
            window.runtimePlayer.inputProfile.lookForward()
          )
        }
        onCenterModel={() =>
          void input.runStageAction(() =>
            window.runtimePlayer.stageView.centerModel()
          )
        }
        onUpdateStageMotionSettings={(update) =>
          void input.runStageAction(() =>
            window.runtimePlayer.stageView.updateStageMotionSettings(update)
          )
        }
        onCaptureStagePng={() => void input.captureStagePng()}
        onOpenStagePngCaptureFolder={() =>
          void input.openStagePngCaptureFolder()
        }
      />
    );
  }

  if (input.activePage === "input") {
    if (input.selectionStatus?.displayedKind === "3d" && !input.inputProfileStatus?.threeDCalibration) {
      return <p role="status" className="text-sm text-neutral-300">Checking 3D calibration</p>;
    }
    return (
      <InputPage
        inputStatus={input.inputStatus}
        profileStatus={input.inputProfileStatus}
        receivePortInput={input.receivePortInput}
        iphoneHostInput={input.iphoneHostInput}
        inputBusy={input.inputBusy}
        calibrationName={input.calibrationName}
        lookForwardAvailable={input.lookForwardAvailable}
        drivenByPhysiology={input.drivenByPhysiology}
        onReceivePortInputChange={input.setReceivePortInput}
        onIphoneHostInputChange={input.setIphoneHostInput}
        onConnectInput={() => void input.connectInputSource()}
        onDisconnectInput={() => void input.disconnectInputSource()}
        onLookForward={() =>
          void input.runInputProfileAction(() =>
            window.runtimePlayer.inputProfile.lookForward()
          )
        }
        onSetActiveProfile={(profileId) =>
          void input.runInputProfileAction(() =>
            window.runtimePlayer.inputProfile.setActiveProfile({ profileId })
          )
        }
        onUseTemporaryDefaults={() =>
          void input.runInputProfileAction(() =>
            window.runtimePlayer.inputProfile.useTemporaryDefaults()
          )
        }
        onStartCalibration={(request = {}) =>
          void input.runInputProfileAction(() =>
            window.runtimePlayer.inputProfile.startCalibration({
              displayName: input.calibrationName,
              ...request
            })
          )
        }
        onCancelCalibration={() =>
          void input.runInputProfileAction(() =>
            window.runtimePlayer.inputProfile.cancelCalibration()
          )
        }
        onRecordCalibrationSample={() =>
          void input.runInputProfileAction(() =>
            window.runtimePlayer.inputProfile.recordCalibrationSample()
          )
        }
        onAdvanceCalibrationPrompt={() =>
          void input.runInputProfileAction(() =>
            window.runtimePlayer.inputProfile.advanceCalibrationPrompt()
          )
        }
        onFinishCalibration={() =>
          void input.runInputProfileAction(() =>
            window.runtimePlayer.inputProfile.finishCalibration({
              displayName: input.calibrationName
            })
          )
        }
        onCalibrationNameChange={input.setCalibrationName}
      />
    );
  }

  if (input.activePage === "mapping") {
    return (
      <MappingPage
        runtimeExportStatus={input.runtimeExportStatus}
        inputStatus={input.inputStatus}
        profileStatus={input.inputProfileStatus}
        mappingStatus={input.mappingStatus}
        drivenByPhysiology={input.drivenByPhysiology}
        onOpenRuntimeExport={() => void input.openRuntimeExportDirectory()}
        onConnectInput={() => void input.connectInputSource()}
        onStartCalibration={() => {
          input.setActivePage("input");
          void input.runInputProfileAction(() =>
            window.runtimePlayer.inputProfile.startCalibration({
              displayName: input.calibrationName,
              mode: "full"
            })
          );
        }}
        onResetToAutoMap={() =>
          void input.runMappingAction(() =>
            window.runtimePlayer.modelMapping.resetToAutoMap()
          )
        }
        onRetryProfileSave={() =>
          void input.runMappingAction(() =>
            window.runtimePlayer.modelMapping.retryProfileSave()
          )
        }
        onUpdateSlot={(request: RuntimePlayerMappingSlotUpdateRequest) =>
          void input.runMappingAction(() =>
            window.runtimePlayer.modelMapping.updateSlot(request)
          )
        }
        onSetVowelLipsyncEnabled={(enabled: boolean) =>
          void input.runMappingAction(() =>
            window.runtimePlayer.modelMapping.setVowelLipsyncEnabled({
              enabled
            })
          )
        }
      />
    );
  }

  if (input.activePage === "dynamics-tune") {
    return renderControlWindowDynamicsTuneRoute({
      dynamicsTuningStatus: input.dynamicsTuningStatus,
      runDynamicsTuneAction: input.runDynamicsTuneAction
    });
  }

  if (input.activePage === "physiology") {
    return renderControlWindowPhysiologyRoute({
      physiologyStatus: input.physiologyStatus,
      runPhysiologyAction: input.runPhysiologyAction
    });
  }

  if (input.activePage === "channel") {
    return renderControlWindowChannelRoute({
      channelStatus: input.channelStatus,
      runChannelAction: input.runChannelAction,
      onCopyChannelUrl: () => void input.copyChannelUrl()
    });
  }

  if (input.activePage === "stage") {
    return (
      <StagePage
        selectionStatus={input.selectionStatus}
        onOpenOverview={input.openOverview}
        stageState={input.stageState}
        inputProfileStatus={input.inputProfileStatus}
        runtimeExportStatus={input.runtimeExportStatus}
        browserSourceStatus={input.browserSourceStatus}
        drivenByPhysiology={motionDrive}
        stagePngCaptureBusy={input.stagePngCaptureBusy}
        onFocusStage={() =>
          void input.runStageAction(() => window.runtimePlayer.stageView.focusStage())
        }
        onResetView={() =>
          void input.runStageAction(() =>
            window.runtimePlayer.stageView.resetView()
          )
        }
        onCenterModel={() =>
          void input.runStageAction(() =>
            window.runtimePlayer.stageView.centerModel()
          )
        }
        onUpdateStageMotionSettings={(update) =>
          void input.runStageAction(() =>
            window.runtimePlayer.stageView.updateStageMotionSettings(update)
          )
        }
        onStartDepthScaleCalibration={() => {
          input.setActivePage("input");
          void input.runInputProfileAction(() =>
            window.runtimePlayer.inputProfile.startCalibration(
              createDepthScaleCalibrationRequest({
                profileStatus: input.inputProfileStatus,
                calibrationName: input.calibrationName
              })
            )
          );
        }}
        onSetArrangeMode={(enabled) =>
          void input.runStageAction(() =>
            window.runtimePlayer.stageView.setArrangeMode(enabled)
          )
        }
        onSetClickThrough={(enabled) =>
          void input.runStageAction(() =>
            window.runtimePlayer.stageView.setClickThrough(enabled)
          )
        }
        onSetAlwaysOnTop={(enabled) =>
          void input.runStageAction(() =>
            window.runtimePlayer.stageView.setAlwaysOnTop(enabled)
          )
        }
        onCopyBrowserSourceUrl={() => void input.copyBrowserSourceUrl()}
        onCopyWindowTitle={() =>
          void input.runStageAction(() =>
            window.runtimePlayer.stageView.copyWindowTitle()
          )
        }
        onCaptureStagePng={() => void input.captureStagePng()}
        onOpenStagePngCaptureFolder={() =>
          void input.openStagePngCaptureFolder()
        }
        onOpenRuntimeExport={() => void input.openRuntimeExportDirectory()}
        onRetryRuntimeExportRestore={() =>
          void input.retryRuntimeExportRestore()
        }
      />
    );
  }

  if (input.activePage === "performance-diagnostics") {
    return (
      <PerformanceDiagnosticsPage
        inputStatus={input.inputStatus}
        stageState={input.stageState}
        nativeStageMetrics={input.nativeStageRenderMetrics}
        browserSourceStatus={input.browserSourceStatus}
        onCopyReport={(reportText) =>
          void input.copyPerformanceDiagnosticsReport(reportText)
        }
      />
    );
  }

  return (
    <OverviewPage
      selectionStatus={input.selectionStatus}
      characters={window.runtimePlayer.characters}
      outputs={window.runtimePlayer.outputs}
      browserSourceStatus={input.browserSourceStatus}
      runtimeExportStatus={input.runtimeExportStatus}
      inputStatus={input.inputStatus}
      profileStatus={input.inputProfileStatus}
      mappingStatus={input.mappingStatus}
      stageViewStatus={input.stageViewStatus}
      stageWindowStatus={input.stageWindowStatus}
      physiologyStatus={input.physiologyStatus}
      channelStatus={input.channelStatus}
      providesPhysiology={input.providesPhysiology}
      providesChannel={input.providesChannel}
      onOpenRuntimeExport={() => void input.openRuntimeExportDirectory()}
      onRetryRuntimeExportRestore={() =>
        void input.retryRuntimeExportRestore()
      }
      onConnectInput={() => void input.connectInputSource()}
      onLookForward={() =>
        void input.runInputProfileAction(() =>
          window.runtimePlayer.inputProfile.lookForward()
        )
      }
      onStartCalibration={() => {
        input.setActivePage("input");
        void input.runInputProfileAction(() =>
          window.runtimePlayer.inputProfile.startCalibration({
            displayName: input.calibrationName,
            mode: "full"
          })
        );
      }}
      onUseTemporaryDefaults={() =>
        void input.runInputProfileAction(() =>
          window.runtimePlayer.inputProfile.useTemporaryDefaults()
        )
      }
      onSelectPage={input.setActivePage}
      inputBusy={input.inputBusy}
      lookForwardAvailable={input.lookForwardAvailable}
    />
  );
}

function createDepthScaleCalibrationRequest(input: {
  readonly profileStatus: RuntimePlayerInputProfileStatus | null;
  readonly calibrationName: string;
}): RuntimePlayerInputProfileStartCalibrationRequest {
  if (canStartNearFarSectionCalibration(input.profileStatus)) {
    return {
      displayName: input.calibrationName,
      mode: "section",
      section: "head-position-near-far"
    };
  }

  return {
    displayName: input.calibrationName,
    mode: "missing-only"
  };
}

function canStartNearFarSectionCalibration(
  status: RuntimePlayerInputProfileStatus | null
): boolean {
  if (
    status?.profileMode !== "saved" ||
    status.activeProfile === null ||
    status.temporaryDefaultsActive
  ) {
    return false;
  }

  return status.activeProfile.calibrationSections.some(
    (section) =>
      section.key === "head-position-left-right" &&
      section.status === "ready"
  );
}

function createRuntimeExportFeedback(
  result: Exclude<RuntimeExportOpenDirectoryResult, { result: "superseded" }>
): ControlFeedback {
  if (result.result === "canceled") {
    return {
      message: "Runtime Export selection canceled.",
      tone: "neutral"
    };
  }

  if (result.result === "loaded") {
    return {
      message: `Runtime Export loaded: ${result.runtimeExport.summary.modelDisplayName}`,
      tone: "success"
    };
  }

  return {
    message: result.runtimeExport.error.message,
    tone: "error"
  };
}

function createRuntimeExportRestoreFeedback(
  result: Exclude<RuntimeExportRestoreLastDirectoryResult, { result: "superseded" }>
): ControlFeedback {
  if (result.result === "not-configured") {
    return {
      message: "No saved Runtime Export to restore.",
      tone: "neutral"
    };
  }

  if (result.result === "loaded") {
    return {
      message: `Runtime Export restored: ${result.runtimeExport.summary.modelDisplayName}`,
      tone: "success"
    };
  }

  return {
    message: result.runtimeExport.error.message,
    tone: "error"
  };
}

function parseReceivePortInput(value: string): number | null {
  const port = Number(value);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return null;
  }

  return port;
}

function getInputConnectFeedback(status: RuntimePlayerInputStatus): string {
  if (status.connectionState === "error") {
    return status.errorMessage ?? "Input receiver failed to start.";
  }

  if (status.iphoneHost !== undefined) {
    const handshake = status.diagnostics.handshake;
    if (handshake?.result === "error") {
      return `Listening on UDP ${status.receivePort}; start request failed: ${handshake.errorMessage ?? "unknown error"}.`;
    }

    if (handshake?.result === "sent") {
      return `Listening on UDP ${status.receivePort}; start request sent to ${status.iphoneHost}.`;
    }

    return `Listening on UDP ${status.receivePort}; start request pending for ${status.iphoneHost}.`;
  }

  return `Listening on UDP ${status.receivePort}.`;
}

async function writeClipboardText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText !== undefined) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const textArea = document.createElement("textarea");
  textArea.value = text;
  textArea.style.position = "fixed";
  textArea.style.left = "-9999px";
  document.body.append(textArea);
  textArea.focus();
  textArea.select();

  try {
    if (!document.execCommand("copy")) {
      throw new Error("Clipboard write failed.");
    }
  } finally {
    textArea.remove();
  }
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
