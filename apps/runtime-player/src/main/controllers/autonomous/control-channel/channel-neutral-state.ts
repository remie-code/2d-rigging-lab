import type { NeutralGestureEvent, NeutralRequest } from "../../../control-channel/contract/channel-protocol-contract";
import {
  neutralAttentionValues, neutralFocusValues, neutralParticipationValues,
  type NeutralContext
} from "./neutral-context";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function member<T extends string>(values: readonly T[], value: unknown): value is T {
  return values.some((entry) => entry === value);
}

export function parseNeutralRequest(value: unknown): NeutralRequest | null {
  if (!isRecord(value)) return null;
  const { op, generation, context } = value;
  if (typeof generation !== "number" || !Number.isSafeInteger(generation) || generation < 1) return null;
  if (op === "clear" && Object.keys(value).length === 2) return { op, generation };
  if (op !== "set" || Object.keys(value).length !== 3 ||
      !isRecord(context) || Object.keys(context).length !== 3) return null;
  const { attention, focus, participation } = context;
  if (!member(neutralAttentionValues, attention) || !member(neutralFocusValues, focus) ||
      !member(neutralParticipationValues, participation)) return null;
  return { op, generation, context: Object.freeze({ attention, focus, participation }) };
}

export type NeutralSnapshot = {
  readonly connectionGeneration: number;
  readonly generation: number;
  readonly context: NeutralContext;
  /** Only call when playback actually starts. A retained, superseded snapshot is inert. */
  readonly reportGesture: (gestureId: string) => boolean;
};

/** One per server. Only a valid neutral request takes ownership, never a diagnostic connection. */
export class NeutralChannelState {
  #owner = 0;
  #generation = 0;
  #screenEpoch = 0;
  #contextEpoch = 0;
  #current: NeutralSnapshot | null = null;

  get owner(): number { return this.#owner; }

  /** Even a move away from the game and back between ticks invalidates the previous point. */
  get screenEpoch(): number { return this.#screenEpoch; }

  /** A repeated set with exactly the same three hints is still the same gesture context. */
  get contextEpoch(): number { return this.#contextEpoch; }

  get current(): NeutralSnapshot | null {
    return this.#current;
  }

  accepts(connection: number, request: NeutralRequest): boolean {
    if (connection !== this.#owner) return connection > this.#owner;
    if (request.generation !== this.#generation) return request.generation > this.#generation;
    return request.op === "clear" || this.#current !== null;
  }

  apply(connectionGeneration: number, request: NeutralRequest, send: (event: NeutralGestureEvent) => void): void {
    if (!this.accepts(connectionGeneration, request)) return;
    const previous = this.#current?.context;
    const changedScreen = connectionGeneration !== this.#owner || request.generation !== this.#generation ||
      request.op === "clear" || request.context.attention !== previous?.attention;
    if (changedScreen) this.#screenEpoch++;
    if (changedScreen || request.context.focus !== previous?.focus ||
        request.context.participation !== previous?.participation) this.#contextEpoch++;
    this.#owner = connectionGeneration;
    this.#generation = request.generation;
    if (request.op === "clear") {
      this.#current = null;
      return;
    }
    const { generation, context } = request;
    const snapshot: NeutralSnapshot = Object.freeze({
      connectionGeneration, generation, context,
      reportGesture: (gestureId: string) => {
        if (this.#current !== snapshot || typeof gestureId !== "string" ||
            !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(gestureId) ||
            Object.hasOwn(Object.prototype, gestureId) || gestureId === "none") return false;
        try {
          send({ v: 1, kind: "neutral.gesture", payload: { generation, context, gestureId } });
          return true;
        } catch {
          // Passive observation must not interrupt the player's frame loop.
          return false;
        }
      }
    });
    this.#current = snapshot;
  }

  disconnect(connection?: number): void {
    // Retain the high-water mark: an older socket must not take back ownership.
    if (connection === undefined || connection === this.#owner) {
      this.#screenEpoch++;
      this.#contextEpoch++;
      this.#current = null;
    }
  }
}
