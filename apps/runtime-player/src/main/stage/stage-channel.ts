import type { RuntimeExportLoadedPayload } from "../../preload/runtime-export-bridge-contract";
import { registerControlChannelBridgeHandlers } from "../controllers/autonomous/channel-bridge-handlers";
import { createChannelAutoOpenStore } from "../controllers/autonomous/control-channel/channel-auto-open";
import { RuntimePlayerControlChannelConfigStore } from "../controllers/autonomous/control-channel/channel-config-store";
import { NeutralChannelState } from "../controllers/autonomous/control-channel/channel-neutral-state";
import { RuntimePlayerControlChannelServer } from "../controllers/autonomous/control-channel/channel-server";
import { runtimePlayerControlChannelDefaultPort } from "../controllers/autonomous/control-channel/channel-slot-ports";
import type { RuntimePlayerControlChannelOverlayStore } from "../controllers/autonomous/control-channel/control-channel-overlay-store";
import { RuntimePlayerControlChannelDiagnosticLog } from "../controllers/autonomous/control-channel/fire-diagnostics";
import { loadNeutralMotionSnapshot } from "../controllers/autonomous/control-channel/neutral-motion-assets";
import { loadSpeechMotionSnapshot } from "../controllers/autonomous/control-channel/speech-motion-assets";
import { createAutoMappingSlots, createDirectTargetCandidates } from "../models/two-d/mapping/runtime-export-auto-mapping";
import type { RuntimePlayerSlotPreferredPortPlan } from "../profile-slots/role-launch-resolution";
import { findFreeLoopbackPort } from "../profile-slots/slot-preferred-port";
import type { RuntimePlayerWindowSet } from "../window-management/runtime-player-windows";

// The server and overlay store live for the Stage. Both write targets belong
// to just one model, and must disappear together while it is being replaced.
export async function createStageChannel(input: {
  readonly windows: RuntimePlayerWindowSet;
  readonly userDataPath: string;
  readonly preferredPort: RuntimePlayerSlotPreferredPortPlan;
  readonly overlayStore: RuntimePlayerControlChannelOverlayStore | null;
  readonly signal: AbortSignal;
}) {
  const { windows, userDataPath, preferredPort, overlayStore, signal } = input;
  let targets: {
    slots: ReturnType<typeof createAutoMappingSlots>;
    parameters: ReturnType<typeof createDirectTargetCandidates>;
  } | null = null;
  let startup;

  // Only the autonomous input subsystem provides an overlay store.
  signal.throwIfAborted();
  if (overlayStore !== null) {
    const diagnosticSink = await RuntimePlayerControlChannelDiagnosticLog.create({ userDataPath });
    signal.throwIfAborted();
    const speechMotionSnapshot = await loadSpeechMotionSnapshot(userDataPath, (message) => {
      console.info(message);
      diagnosticSink.record({ event: "speech_motion.assets", speechMotionAssetDiagnostic: message });
    });
    signal.throwIfAborted();
    const snapshot = await loadNeutralMotionSnapshot(userDataPath, (message) => {
      diagnosticSink.record({ event: "neutral_motion.assets", neutralMotionAssetDiagnostic: message });
    });
    signal.throwIfAborted();
    const neutral = new NeutralChannelState();
    overlayStore.configureNeutralMotion({ snapshot, channel: neutral, diagnosticSink });
    const configStore = new RuntimePlayerControlChannelConfigStore({
      userDataPath,
      createPreferredPort: () => preferredPort.mode === "fixed"
        ? runtimePlayerControlChannelDefaultPort
        : findFreeLoopbackPort()
    });
    const createServer = async () => {
      const config = await configStore.getOrCreateConfig(signal);
      signal.throwIfAborted();
      return new RuntimePlayerControlChannelServer({
        overlayStore,
        token: config.token,
        port: config.preferredPort,
        getCurrentSlots: () => targets?.slots ?? null,
        getMotionParameters: () => targets?.parameters ?? null,
        speechMotionSnapshot,
        neutral,
        diagnosticSink
      });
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
    setChannelModel(payload: RuntimeExportLoadedPayload | null): void {
      if (payload === null) {
        targets = null;
        bridge.publishStatus();
      } else if (overlayStore !== null) {
        targets = {
          slots: createAutoMappingSlots(payload),
          parameters: createDirectTargetCandidates(payload)
        };
      }
    },
    dispose(): Promise<void> {
      signal.removeEventListener("abort", abort);
      return bridge.dispose();
    }
  };
}
