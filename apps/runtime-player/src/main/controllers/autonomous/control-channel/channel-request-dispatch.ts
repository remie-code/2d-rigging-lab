import type { RuntimePlayerMappingSlot } from "../../../../preload/model-mapping-bridge-contract";
import {
  runtimePlayerControlChannelSupportedKinds,
  type GazeRequest,
  type NeutralRequest,
  type RuntimePlayerControlChannelResponseEnvelope
} from "../../../control-channel/contract/channel-protocol-contract";
import { parseNeutralRequest } from "./channel-neutral-state";
import { parseGazeRequest } from "./channel-gaze-state";
import type { ThreeDMotionRequest } from "./channel-body";
import {
  validateControlChannelIntentEnvelope,
  validateControlChannelIntentSet,
  validateControlChannelIntentSpeech,
  validateControlChannelIntentSpeechStream,
  type ControlChannelSpeechStreamCursor
} from "./channel-intent-validation";
import {
  acceptsBodyRevision,
  createControlChannelAcceptedResponse,
  createControlChannelRejectedResponse,
  parseControlChannelRequestEnvelope
} from "./channel-protocol-messages";
import {
  parseMotionCommand,
  parseSpeechMotionRequest,
  type SpeechMotionRequest
} from "./speech-motion-state";
import { speechMotionModelIssue, type SpeechMotionSnapshot, type Stage3dSpeechMotionSnapshot } from "./speech-motion-assets";
import type { RuntimePlayerMappingTarget } from "../../../../preload/model-mapping-bridge-contract";
import type { SpeechMora } from "./speech-timeline-state";

/**
 * The pure decision core of the Control Channel server (C4 §3). Turns one raw
 * client text frame + the current server context into either "ignore" (malformed
 * envelope → keep connection, no reply) or "reply" (a response envelope plus,
 * when accepted, the overlay write the server should apply). Keeping this
 * socket-free makes every rejection code, the accepted+overlay path, the
 * unknown-kind keep-alive, and channelClosed unit-testable without a live server.
 *
 * The overlay expiry instant is FIXED here at acceptance time (C4 §4):
 * `receivedAtMs + (ttlMs ?? defaultWindowMs)`. The server just writes it.
 */

export type ControlChannelOverlayWrite = {
  readonly slotId: string;
  readonly value: number;
  readonly expiresAtMs: number;
};

/**
 * The envelope write for an accepted `intent.envelope` (C5 §2). The spec is the
 * Domain A store's {@link RuntimePlayerControlChannelEnvelopeSpec}. Unlike the
 * overlay write, there is NO absolute instant here: `startAtMs` = the acceptance
 * time is supplied by the server (`setEnvelope(slotId, spec, nowMs())`), keeping
 * this decision core timing-symmetric with the curve store's own clock ownership.
 */
export type ControlChannelEnvelopeWrite = {
  readonly slotId: string;
  readonly spec: {
    readonly peak: number;
    readonly attackMs: number;
    readonly sustainMs: number;
    readonly decayMs: number;
  };
};

/**
 * The speech write for an accepted `intent.speech` (C6 §2). Carries the validated
 * mora列 (Domain A's {@link SpeechMora} shape). Like the envelope write there is NO
 * absolute instant here: `startAtMs` = the acceptance time is supplied by the server
 * (`setSpeech(moras, nowMs())`), so the group evaluator owns its own clock.
 */
export type ControlChannelSpeechWrite = {
  readonly moras: readonly SpeechMora[];
};

/**
 * The streamed-utterance write for an accepted `intent.speechStream` (voice swap Wave 1).
 * Like the speech write there is NO absolute instant: the server supplies the acceptance
 * time (`openSpeechStream(id, nowMs())` = t=0, `appendSpeechStream(id, moras, nowMs())`,
 * `endSpeechStream(id, nowMs())`). An append/end for a non-current utteranceId is still
 * returned as a write — the store is the authority that ignores it.
 */
export type ControlChannelSpeechStreamWrite =
  | { readonly op: "open"; readonly utteranceId: string }
  | { readonly op: "end"; readonly utteranceId: string }
  | {
      readonly op: "append";
      readonly utteranceId: string;
      readonly moras: readonly SpeechMora[];
    };

export type ControlChannelRequestDispatch =
  | { readonly kind: "ignore" }
  | {
      readonly kind: "reply";
      readonly reply: RuntimePlayerControlChannelResponseEnvelope;
      readonly overlay?: ControlChannelOverlayWrite;
      readonly envelope?: ControlChannelEnvelopeWrite;
      readonly speech?: ControlChannelSpeechWrite;
      readonly speechStream?: ControlChannelSpeechStreamWrite;
      readonly motion?: SpeechMotionRequest;
      readonly threeDMotion?: ThreeDMotionRequest;
      readonly neutral?: NeutralRequest;
      readonly gaze?: GazeRequest;
    };

export type DispatchControlChannelRequestInput = {
  readonly text: string;
  /**
   * Whether the channel is currently accepting intents. False while the channel
   * is Closed / closing → the request is rejected with `channelClosed`.
   */
  readonly accepting: boolean;
  readonly getCurrentSlots: () => readonly RuntimePlayerMappingSlot[] | null;
  readonly getMotionParameters?: () => readonly RuntimePlayerMappingTarget[] | null;
  readonly speechMotionSnapshot?: SpeechMotionSnapshot;
  readonly threeDSnapshot?: Stage3dSpeechMotionSnapshot;
  /** A previously selected body is being replaced. Initial selection and explicit stop are excluded. */
  readonly exchanging?: boolean;
  /** A delayed utterance cannot take ownership back from a newer connection. */
  readonly retiredSpeechOwner?: boolean;
  readonly revision?: { readonly current: number; readonly initial: number; readonly attached: boolean };
  readonly acceptsNeutral?: (request: NeutralRequest) => boolean;
  readonly acceptsGaze?: (request: GazeRequest) => boolean;
  /** Wall-clock instant the request was received (overlay expiry anchor). */
  readonly receivedAtMs: number;
  /** Default TTL window applied when the intent omits `ttlMs` (C4 §4). */
  readonly defaultWindowMs: number;
  /**
   * The store's open streamed utterance (voice swap Wave 1) for the append continuity /
   * whole-utterance cap check. Absent → treated as "no utterance open".
   */
  readonly getSpeechStreamCursor?: () => ControlChannelSpeechStreamCursor | null;
};

export function dispatchControlChannelRequest(
  input: DispatchControlChannelRequestInput
): ControlChannelRequestDispatch {
  const envelope = parseControlChannelRequestEnvelope(input.text);
  if (envelope === null) {
    // Not a correlatable envelope: drop silently, keep the connection (§3.5).
    return { kind: "ignore" };
  }

  if (!input.accepting) {
    return {
      kind: "reply",
      reply: createControlChannelRejectedResponse({
        replyTo: envelope.id,
        code: "channelClosed",
        message: "The control channel is not accepting intents."
      })
    };
  }

  if (!isSupportedKind(envelope.kind) || (envelope.kind === "intent.neutral" && !input.acceptsNeutral) ||
      (envelope.kind === "intent.gaze" && !input.acceptsGaze)) {
    // Unknown kind: reject, but the connection stays open (§3.5).
    return {
      kind: "reply",
      reply: createControlChannelRejectedResponse({
        replyTo: envelope.id,
        code: "unknownKind",
        message: `Unsupported request kind: ${envelope.kind}.`
      })
    };
  }

  if (envelope.kind === "intent.gaze") {
    const gaze = parseGazeRequest(envelope.payload);
    if (!gaze || !input.revision?.attached || gaze.bodyRevision !== input.revision.current ||
        !input.acceptsGaze?.(gaze)) {
      return {
        kind: "reply",
        reply: createControlChannelRejectedResponse({
          replyTo: envelope.id, code: "invalidPayload", message: "Invalid or retired gaze observation."
        })
      };
    }
    return { kind: "reply", reply: createControlChannelAcceptedResponse(envelope.id), gaze };
  }

  if (envelope.kind === "intent.neutral") {
    const neutral = parseNeutralRequest(envelope.payload);
    if (!neutral || !input.acceptsNeutral?.(neutral)) {
      return {
        kind: "reply",
        reply: createControlChannelRejectedResponse({
          replyTo: envelope.id, code: "invalidPayload",
          message: neutral ? "Retired neutral generation." : "Invalid neutral context."
        })
      };
    }
    return { kind: "reply", reply: createControlChannelAcceptedResponse(envelope.id), neutral };
  }

  if (input.retiredSpeechOwner && (envelope.kind === "intent.speech" ||
      (envelope.kind === "intent.speechStream" && (envelope.payload as { op?: unknown } | null)?.op === "open"))) {
    return {
      kind: "reply",
      reply: createControlChannelRejectedResponse({
        replyTo: envelope.id, code: "invalidPayload", message: "Retired speech owner."
      })
    };
  }

  if (envelope.kind === "intent.motion") {
    const rejectMotion = (message: string): ControlChannelRequestDispatch => ({
      kind: "reply", reply: createControlChannelRejectedResponse({ replyTo: envelope.id, code: "invalidPayload", message })
    });
    let payload = envelope.payload;
    if (input.revision) {
      if (!input.revision.attached || !payload || typeof payload !== "object" || Array.isArray(payload)) {
        return rejectMotion("No active body or invalid motion payload.");
      }
      const { bodyRevision, ...command } = payload as Record<string, unknown>;
      if (!acceptsBodyRevision(bodyRevision, input.revision.current, input.revision.initial)) {
        return rejectMotion("Retired body revision.");
      }
      payload = command;
    }
    if (input.threeDSnapshot) {
      const command = parseMotionCommand(payload);
      if (!command || "stageY" in command) return rejectMotion("Invalid 3D speech motion request.");
      const reply = createControlChannelAcceptedResponse(envelope.id);
      if (!("performanceId" in command)) return { kind: "reply", reply, threeDMotion: command };
      const selection = input.threeDSnapshot.resolve(command.performanceId, command.attentionTargetId);
      if ("reason" in selection) return rejectMotion(selection.reason);
      return { kind: "reply", reply, threeDMotion: { ...command, clipId: selection.clipId } };
    }
    let selectionReason: string | undefined;
    let motion = parseSpeechMotionRequest(
      payload, (reason) => { selectionReason = reason; },
      input.speechMotionSnapshot
    );
    if (motion === null) {
      return {
        kind: "reply",
        reply: createControlChannelRejectedResponse({
          replyTo: envelope.id, code: "invalidPayload", message: selectionReason ?? "Invalid speech motion request."
        })
      };
    }
    if (motion.op === "play" && "clip" in motion) {
      const parameters = input.getMotionParameters?.() ?? null;
      const issue = speechMotionModelIssue(motion.clip, parameters, input.getCurrentSlots());
      if (issue) {
        return {
          kind: "reply",
          reply: createControlChannelRejectedResponse({
            replyTo: envelope.id, code: "motionModelMismatch", message: issue
          })
        };
      }
      motion = { ...motion, parameters: parameters ?? [] };
    }
    return { kind: "reply", reply: createControlChannelAcceptedResponse(envelope.id), motion };
  }

  // Existing slot and mouth requests. intent.set → overlay write (C4 path,
  // UNCHANGED); intent.envelope → envelope write into the per-slot curve machine;
  // intent.speech → speech write into the Domain A group timeline evaluator;
  // intent.speechStream → streamed-utterance write into the same evaluator.
  if (envelope.kind === "intent.speechStream") {
    return dispatchIntentSpeechStream(envelope.id, envelope.payload, input);
  }
  if (envelope.kind === "intent.speech") {
    return dispatchIntentSpeech(envelope.id, envelope.payload, input);
  }
  if (envelope.kind === "intent.envelope") {
    return dispatchIntentEnvelope(envelope.id, envelope.payload, input);
  }
  return dispatchIntentSet(envelope.id, envelope.payload, input);
}

function dispatchIntentSet(
  id: string,
  payload: unknown,
  input: DispatchControlChannelRequestInput
): ControlChannelRequestDispatch {
  const validation = validateControlChannelIntentSet({
    payload,
    speechWithoutSlots: !!input.threeDSnapshot || !!input.exchanging,
    getCurrentSlots: input.getCurrentSlots
  });

  if (!validation.ok) {
    return {
      kind: "reply",
      reply: createControlChannelRejectedResponse({
        replyTo: id,
        code: validation.code,
        message: validation.message
      })
    };
  }

  const ttlMs = validation.ttlMs ?? input.defaultWindowMs;
  return {
    kind: "reply",
    reply: createControlChannelAcceptedResponse(id),
    overlay: {
      slotId: validation.slotId,
      value: validation.value,
      expiresAtMs: input.receivedAtMs + ttlMs
    }
  };
}

function dispatchIntentEnvelope(
  id: string,
  payload: unknown,
  input: DispatchControlChannelRequestInput
): ControlChannelRequestDispatch {
  const validation = validateControlChannelIntentEnvelope({
    payload,
    getCurrentSlots: input.threeDSnapshot ? () => null : input.getCurrentSlots
  });

  if (!validation.ok) {
    return {
      kind: "reply",
      reply: createControlChannelRejectedResponse({
        replyTo: id,
        code: validation.code,
        message: validation.message
      })
    };
  }

  return {
    kind: "reply",
    reply: createControlChannelAcceptedResponse(id),
    envelope: {
      slotId: validation.slotId,
      spec: {
        peak: validation.peak,
        attackMs: validation.attackMs,
        sustainMs: validation.sustainMs,
        decayMs: validation.decayMs
      }
    }
  };
}

function dispatchIntentSpeech(
  id: string,
  payload: unknown,
  input: DispatchControlChannelRequestInput
): ControlChannelRequestDispatch {
  const validation = validateControlChannelIntentSpeech({
    payload,
    speechWithoutSlots: !!input.threeDSnapshot || !!input.exchanging,
    getCurrentSlots: input.getCurrentSlots
  });

  if (!validation.ok) {
    return {
      kind: "reply",
      reply: createControlChannelRejectedResponse({
        replyTo: id,
        code: validation.code,
        message: validation.message
      })
    };
  }

  return {
    kind: "reply",
    reply: createControlChannelAcceptedResponse(id),
    speech: {
      moras: validation.moras
    }
  };
}

function dispatchIntentSpeechStream(
  id: string,
  payload: unknown,
  input: DispatchControlChannelRequestInput
): ControlChannelRequestDispatch {
  const validation = validateControlChannelIntentSpeechStream({
    payload,
    speechWithoutSlots: !!input.threeDSnapshot || !!input.exchanging,
    getCurrentSlots: input.getCurrentSlots,
    ...(input.getSpeechStreamCursor !== undefined
      ? { getSpeechStreamCursor: input.getSpeechStreamCursor }
      : {})
  });

  if (!validation.ok) {
    return {
      kind: "reply",
      reply: createControlChannelRejectedResponse({
        replyTo: id,
        code: validation.code,
        message: validation.message
      })
    };
  }

  return {
    kind: "reply",
    reply: createControlChannelAcceptedResponse(id),
    speechStream:
      validation.op === "append"
        ? {
            op: "append",
            utteranceId: validation.utteranceId,
            moras: validation.moras
          }
        : validation.op === "open"
          ? { op: "open", utteranceId: validation.utteranceId }
          : { op: "end", utteranceId: validation.utteranceId }
  };
}

function isSupportedKind(kind: string): boolean {
  return (runtimePlayerControlChannelSupportedKinds as readonly string[])
    .includes(kind);
}
