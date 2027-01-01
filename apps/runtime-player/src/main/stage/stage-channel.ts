import type { RuntimeExportLoadedPayload } from "../../preload/runtime-export-bridge-contract";
import { registerControlChannelBridgeHandlers } from "../controllers/autonomous/channel-bridge-handlers";
import { createChannelAutoOpenStore } from "../controllers/autonomous/control-channel/channel-auto-open";
import { createStageThreeDChannel, type ChannelBody, type StageThreeDChannel } from "../controllers/autonomous/control-channel/channel-body";
import { RuntimePlayerControlChannelConfigStore } from "../controllers/autonomous/control-channel/channel-config-store";
import { NeutralChannelState } from "../controllers/autonomous/control-channel/channel-neutral-state";
import { GazeChannelState } from "../controllers/autonomous/control-channel/channel-gaze-state";
import { RuntimePlayerControlChannelServer } from "../controllers/autonomous/control-channel/channel-server";
import { runtimePlayerControlChannelDefaultPort } from "../controllers/autonomous/control-channel/channel-slot-ports";
import type { RuntimePlayerControlChannelOverlayStore } from "../controllers/autonomous/control-channel/control-channel-overlay-store";
import { RuntimePlayerControlChannelDiagnosticLog } from "../controllers/autonomous/control-channel/fire-diagnostics";
import { loadNeutralMotionSnapshot } from "../controllers/autonomous/control-channel/neutral-motion-assets";
import { loadSpeechMotionSnapshot, type SpeechMotionLibrary } from "../controllers/autonomous/control-channel/speech-motion-assets";
import { createAutoMappingSlots, createDirectTargetCandidates } from "../models/two-d/mapping/runtime-export-auto-mapping";
import type { RuntimePlayerSlotPreferredPortPlan } from "../profile-slots/role-launch-resolution";
import { findFreeLoopbackPort } from "../profile-slots/slot-preferred-port";
import type { RuntimePlayerWindowSet } from "../window-management/runtime-player-windows";

export type { StageThreeDChannel, StageThreeDMotionEvent } from "../controllers/autonomous/control-channel/channel-body";

// The Stage owns the speech clock. Body-specific outputs disappear during replacement.
export async function createStageChannel(input: {
  readonly windows: RuntimePlayerWindowSet;
  readonly userDataPath: string;
  readonly preferredPort: RuntimePlayerSlotPreferredPortPlan;
  readonly overlayStore: RuntimePlayerControlChannelOverlayStore | null;
  readonly signal: AbortSignal;
}) {
  const { windows, userDataPath, preferredPort, overlayStore, signal } = input;
  let body: ChannelBody = null;
  let server: RuntimePlayerControlChannelServer | undefined;
  let library: SpeechMotionLibrary | undefined;
  let threeD: StageThreeDChannel | undefined;
  let startup;

  function setBody(next: ChannelBody, reason?: "stop"): void {
    if (body === next && !reason) return;
    body = next;
    if (server) server.setBody(next, reason);
    else if (reason === "stop") overlayStore?.clearAll();
  }

  // Only the autonomous input subsystem provides an overlay store.
  signal.throwIfAborted();
  if (overlayStore !== null) {
    const diagnosticSink = await RuntimePlayerControlChannelDiagnosticLog.create({ userDataPath });
    signal.throwIfAborted();
    library = await loadSpeechMotionSnapshot(userDataPath, (message) => {
      console.info(message);
      diagnosticSink.record({ event: "speech_motion.assets", speechMotionAssetDiagnostic: message });
    });
    signal.throwIfAborted();
    const neutral = new NeutralChannelState();
    const gaze = new GazeChannelState(neutral);
    threeD = createStageThreeDChannel(library, overlayStore, () => body, setBody, { neutral, gaze, diagnosticSink });
    const snapshot = await loadNeutralMotionSnapshot(userDataPath, (message) => {
      diagnosticSink.record({ event: "neutral_motion.assets", neutralMotionAssetDiagnostic: message });
    });
    signal.throwIfAborted();
    overlayStore.configureNeutralMotion({ snapshot, channel: neutral, gaze, diagnosticSink });
    const configStore = new RuntimePlayerControlChannelConfigStore({
      userDataPath,
      createPreferredPort: () => preferredPort.mode === "fixed"
        ? runtimePlayerControlChannelDefaultPort
        : findFreeLoopbackPort()
    });
    const createServer = async () => {
      const config = await configStore.getOrCreateConfig(signal);
      signal.throwIfAborted();
      server = new RuntimePlayerControlChannelServer({
        overlayStore,
        token: config.token,
        port: config.preferredPort,
        body,
        neutral,
        gaze,
        diagnosticSink
      });
      return server;
    };
    const preferences = createChannelAutoOpenStore(userDataPath);
    // Keep the Stage usable even if either file needs repair. An explicit
    // open retries the failed read without regenerating existing credentials.
    const autoOpen = await preferences.load().catch(() => null);
    signal.throwIfAborted();
    startup = { autoOpen, preferences, createServer };
  }

  const bridge = registerControlChannelBridgeHandlers({
    windows, server: null, overlayStore, ...(startup && { startup })
  });
  const abort = () => { void bridge.dispose().catch(() => undefined); };
  signal.addEventListener("abort", abort, { once: true });
  return {
    threeD,
    setChannelModel(payload: RuntimeExportLoadedPayload | null, reason?: "stop"): void {
      if (payload === null) {
        setBody(null, reason);
        bridge.publishStatus();
      } else if (library) {
        const slots = createAutoMappingSlots(payload);
        const parameters = createDirectTargetCandidates(payload);
        setBody({ kind: "2d", slots, parameters, snapshot: library.forTwoD(parameters, slots) });
      }
    },
    dispose(): Promise<void> {
      signal.removeEventListener("abort", abort);
      return bridge.dispose();
    }
  };
}
