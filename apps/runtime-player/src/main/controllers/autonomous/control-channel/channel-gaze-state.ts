import type { GazeRequest } from "../../../control-channel/contract/channel-protocol-contract";
import type { NeutralChannelState } from "./channel-neutral-state";
import { fields, numberIn } from "./motion-asset-files";

export type ScreenGaze = { readonly x: number; readonly y: number; readonly strength: number };

function counter(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function parseGazeRequest(value: unknown): GazeRequest | null {
  if (!fields(value, "op bodyRevision generation seq x y strength ttlMs")) return null;
  const { op, bodyRevision, generation, seq, x, y, strength, ttlMs } = value;
  if (!counter(bodyRevision) || !counter(generation) || !counter(seq)) return null;
  if (op === "clear" && Object.keys(value).length === 4) return { op, bodyRevision, generation, seq };
  if (op !== "set" || !numberIn(x, 0, 1) || !numberIn(y, 0, 1) || !numberIn(strength, 0, 1) ||
      !numberIn(ttlMs, 1, 1000) || !Number.isInteger(ttlMs)) return null;
  return { op, bodyRevision, generation, seq, x, y, strength, ttlMs };
}

/** One observation stream per Stage. Discarding a target never rewinds its sequence. */
export class GazeChannelState {
  readonly #neutral: NeutralChannelState;
  #owner = 0;
  #generation = -1;
  #seq = -1;
  #epoch = 0;
  #target: { screen: number; expiresAt: number; point: ScreenGaze } | null = null;

  constructor(neutral: NeutralChannelState) {
    this.#neutral = neutral;
  }

  /** A consumer with a delayed reaction must drop queued points whenever this changes. */
  get epoch(): number { return this.#epoch; }

  accepts(owner: number, request: GazeRequest): boolean {
    // Only a neutral request can claim a scene. An observation on another socket cannot steal it.
    if (!this.#neutral.owner || owner !== this.#neutral.owner) return false;
    if (owner !== this.#owner) return owner > this.#owner;
    return request.generation === this.#generation ? request.seq > this.#seq : request.generation > this.#generation;
  }

  apply(owner: number, request: GazeRequest, receivedAtMs: number): void {
    if (!this.accepts(owner, request)) return;
    // Catch a gap or a trip away from the game even when there was no intervening frame.
    this.sample(receivedAtMs);
    if (owner !== this.#owner || request.generation !== this.#generation) this.#epoch++;
    this.#owner = owner;
    this.#generation = request.generation;
    this.#seq = request.seq;
    const scene = this.#neutral.current;
    if (request.op === "clear" || scene?.connectionGeneration !== owner || scene.context.attention !== "game") {
      this.disconnect();
      return;
    }
    const { x, y, strength, ttlMs } = request;
    this.#target = { screen: this.#neutral.screenEpoch, expiresAt: receivedAtMs + ttlMs, point: { x, y, strength } };
  }

  sample(nowMs: number): ScreenGaze | null {
    if (this.#target && (this.#target.screen !== this.#neutral.screenEpoch || nowMs >= this.#target.expiresAt)) {
      this.disconnect();
    }
    return this.#target?.point ?? null;
  }

  disconnect(owner?: number): void {
    if (owner === undefined || owner === this.#owner) {
      this.#target = null;
      this.#epoch++;
    }
  }
}
