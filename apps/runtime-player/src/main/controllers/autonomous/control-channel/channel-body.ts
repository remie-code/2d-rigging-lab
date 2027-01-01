import type { RuntimePlayerMappingSlot, RuntimePlayerMappingTarget } from "../../../../preload/model-mapping-bridge-contract";
import type { RuntimePlayerControlChannelOverlayStore } from "./control-channel-overlay-store";
import type { GazeChannelState, ScreenGaze } from "./channel-gaze-state";
import { NeutralChannelState } from "./channel-neutral-state";
import type { RuntimePlayerControlChannelDiagnosticSink } from "./fire-diagnostics";
import { Stage3dNeutral, type Stage3dGestureStarted, type Stage3dNeutralFrame } from "./stage3d-neutral";
import type { SpeechMotionLibrary, SpeechMotionSnapshot, Stage3dSpeechMotionSnapshot } from "./speech-motion-assets";
import type { Stage3dMotionApproval, Stage3dMotionCapabilities } from "./stage3d-motion-assets";
import { SpeechMotionCursor, type MotionCommand } from "./speech-motion-state";
import { RUNTIME_PLAYER_SPEECH_MOUTH_OPEN_SLOT, RUNTIME_PLAYER_SPEECH_VOWEL_SLOTS } from "./speech-timeline-state";

export type ThreeDMotionRequest = Exclude<MotionCommand, { op: "play" }> |
  (Extract<MotionCommand, { performanceId: string }> & { readonly clipId: string });
export type StageThreeDMotionEvent = ThreeDMotionRequest & { readonly owner: number };

export type ChannelBody = null | {
  readonly kind: "2d";
  readonly snapshot: SpeechMotionSnapshot;
  readonly slots: readonly RuntimePlayerMappingSlot[];
  readonly parameters: readonly RuntimePlayerMappingTarget[];
} | {
  readonly kind: "3d";
  readonly snapshot: Stage3dSpeechMotionSnapshot;
  readonly supportsGaze: boolean;
  readonly apply: (request: ThreeDMotionRequest, owner: number, receivedAtMs: number) => void;
  readonly disconnect: (owner?: number) => void;
};

type ThreeDFrame = {
  readonly mouth: { readonly a: number; readonly i: number; readonly u: number; readonly e: number; readonly o: number; readonly open: number };
  readonly neutral: Stage3dNeutralFrame | null;
  readonly gaze: (ScreenGaze & { readonly epoch: number }) | null;
};

export type StageThreeDChannel = {
  readonly approval: Stage3dMotionApproval;
  bind(capabilities: Stage3dMotionCapabilities, sendEvent: (event: StageThreeDMotionEvent) => void): {
    sample(nowMs: number): ThreeDFrame;
    gestureStarted(event: Stage3dGestureStarted): void;
    release(): void;
  };
};

const closedMouth = Object.freeze({ a: 0, i: 0, u: 0, e: 0, o: 0, open: 0 });

/** Only the current attachment may read or release this Stage's shared timeline. */
export function createStageThreeDChannel(
  library: SpeechMotionLibrary, store: RuntimePlayerControlChannelOverlayStore,
  getBody: () => ChannelBody, setBody: (body: ChannelBody) => void,
  options?: { neutral: NeutralChannelState; gaze: GazeChannelState; random?: () => number;
    diagnosticSink?: RuntimePlayerControlChannelDiagnosticSink }
): StageThreeDChannel {
  return {
    approval: library.stage3d,
    bind(capabilities, sendEvent) {
      const cursor = new SpeechMotionCursor();
      const snapshot = library.forThreeD(capabilities);
      const neutral = new Stage3dNeutral(snapshot.neutral, options?.neutral ?? new NeutralChannelState(),
        options?.random, options?.diagnosticSink);
      const gaze = capabilities.gaze ? options?.gaze : undefined;
      const body: ChannelBody = {
        kind: "3d", snapshot, supportsGaze: capabilities.gaze,
        apply(request, owner, receivedAtMs) {
          if (getBody() !== body || !cursor.accept(request, owner)) return;
          if (request.op === "play") neutral.interrupt(receivedAtMs + snapshot.durationMs(request.clipId));
          else if (request.op !== "end") neutral.interrupt(0);
          sendEvent({ ...request, owner });
        },
        disconnect(owner) {
          const cancel = cursor.disconnect(owner);
          if (cancel && getBody() === body) {
            neutral.interrupt(0);
            sendEvent(cancel);
          }
        }
      };
      store.clearBody();
      setBody(body);
      let previous: Record<string, number> = {};
      return {
        sample(nowMs) {
          if (getBody() !== body) return { mouth: closedMouth, neutral: null, gaze: null };
          previous = store.snapshot(nowMs, {}, previous);
          const slots = RUNTIME_PLAYER_SPEECH_VOWEL_SLOTS;
          const point = gaze?.sample(nowMs);
          return {
            mouth: {
              a: previous[slots.a] ?? 0, i: previous[slots.i] ?? 0, u: previous[slots.u] ?? 0,
              e: previous[slots.e] ?? 0, o: previous[slots.o] ?? 0,
              open: previous[RUNTIME_PLAYER_SPEECH_MOUTH_OPEN_SLOT] ?? 0
            },
            neutral: neutral.sample(nowMs),
            gaze: point && gaze ? { ...point, epoch: gaze.epoch } : null
          };
        },
        gestureStarted(event) {
          if (getBody() === body) neutral.started(event);
        },
        release() {
          if (getBody() !== body) return;
          store.clearBody();
          setBody(null);
        }
      };
    }
  };
}
