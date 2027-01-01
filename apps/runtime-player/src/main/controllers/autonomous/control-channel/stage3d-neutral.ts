import type { NeutralChannelState, NeutralSnapshot } from "./channel-neutral-state";
import type { RuntimePlayerControlChannelDiagnosticSink } from "./fire-diagnostics";
import type { NeutralContext } from "./neutral-context";
import { neutralMotionWeight } from "./neutral-motion-assets";
import type { Stage3dNeutralMotion as Motion } from "./stage3d-motion-assets";

type Selection = { readonly owner: number; readonly generation: number; readonly selectionSeq: number };
export type Stage3dNeutralFrame = Selection & { readonly poseId: string | null; readonly gestureId: string | null };
export type Stage3dGestureStarted = Selection & { readonly gestureId: string };

const standalone: NeutralContext = { attention: "none", focus: "normal", participation: "neither" };

/** The parent chooses IDs. Unity owns the pose, the temporary offset and transitions to and from speech. */
export class Stage3dNeutral {
  readonly #motions: readonly Motion[];
  readonly #channel: NeutralChannelState;
  readonly #random: () => number;
  readonly #sink: RuntimePlayerControlChannelDiagnosticSink | undefined;
  readonly #ready = new Map<Motion, number>();
  #scene: NeutralSnapshot | null | undefined;
  #pose: Motion | undefined;
  #gesture: Motion | undefined;
  #lastGesture: Motion | undefined;
  #poseAt = 0;
  #gestureAt = Infinity;
  #gestureUntil = 0;
  #speechUntil = 0;
  #sequence = 0;
  #selectionContext = 0;
  #frame: Stage3dNeutralFrame | null = null;
  #reported = false;

  constructor(motions: readonly Motion[], channel: NeutralChannelState, random = Math.random,
    sink?: RuntimePlayerControlChannelDiagnosticSink) {
    this.#motions = motions;
    this.#channel = channel;
    this.#random = random;
    this.#sink = sink;
  }

  interrupt(untilMs: number): void {
    this.#speechUntil = untilMs;
    if (untilMs === 0) return;
    this.#gesture = undefined;
    this.#gestureAt = Infinity;
  }

  sample(now: number): Stage3dNeutralFrame | null {
    if (!this.#motions.length) return null;
    const current = this.#channel.current;
    const context = current?.context ?? standalone;
    const previous = this.#scene;
    this.#scene = current;
    const changed = previous === undefined || previous?.connectionGeneration !== current?.connectionGeneration ||
      previous?.generation !== current?.generation;
    const old = previous?.context ?? standalone;
    if (changed || old.attention !== context.attention || old.focus !== context.focus) {
      this.#poseAt = now;
      this.#gestureAt = Infinity;
      this.#gesture = undefined;
      if (changed) this.#pose = undefined;
    } else if (old.participation !== context.participation && (!this.#pose || !neutralMotionWeight(this.#pose, context))) {
      // Turns can be short. Let the current posture settle instead of swivelling on every utterance.
      this.#poseAt = Math.min(this.#poseAt, now + this.#between(4000, 8000));
    }
    if (this.#gesture && (now >= this.#gestureUntil || !neutralMotionWeight(this.#gesture, context))) {
      this.#gesture = undefined;
      this.#gestureAt = Infinity;
    }
    const pace = context.focus === "focused" ? 1.7 : 1;
    if (!this.#gesture && now >= this.#poseAt) {
      const { choice, retry } = this.#choose("sustained", context, now);
      this.#poseAt = choice ? now + pace * this.#between(45_000, 90_000) : retry;
      if (choice !== this.#pose) {
        this.#pose = choice;
        if (choice) this.#ready.set(choice, now + choice.cooldownMs);
        this.#gestureAt = Infinity;
      }
    }
    if (!this.#gesture && now >= this.#speechUntil) {
      if (now >= this.#gestureAt && this.#random() < 0.65) {
        const { choice } = this.#choose("temporary", context, now);
        if (choice) {
          this.#lastGesture = this.#gesture = choice;
          this.#gestureUntil = now + choice.durationMs;
          this.#ready.set(choice, now + Math.max(choice.cooldownMs, 30_000));
        }
      }
      if (this.#gestureAt === Infinity || now >= this.#gestureAt) this.#gestureAt = now + pace * this.#between(8000, 16_000);
    }
    const poseId = this.#pose?.id ?? null;
    const gestureId = this.#gesture?.id ?? null;
    if (!poseId && !gestureId) this.#frame = null;
    else if (changed || this.#frame?.poseId !== poseId || this.#frame.gestureId !== gestureId) {
      this.#reported = false;
      this.#selectionContext = this.#channel.contextEpoch;
      this.#frame = {
        owner: current?.connectionGeneration ?? 0, generation: current?.generation ?? 0,
        selectionSeq: ++this.#sequence, poseId, gestureId
      };
    }
    return this.#frame;
  }

  started(event: Stage3dGestureStarted): void {
    const frame = this.#frame;
    const scene = this.#channel.current;
    if (!frame || this.#reported || !this.#gesture || this.#selectionContext !== this.#channel.contextEpoch ||
        event.owner !== frame.owner || event.generation !== frame.generation ||
        event.selectionSeq !== frame.selectionSeq || event.gestureId !== frame.gestureId) return;
    this.#reported = true;
    scene?.reportGesture(event.gestureId);
    this.#sink?.record({
      event: "neutral.gesture", mode: "temporary", gestureId: event.gestureId,
      neutralContext: scene?.context ?? standalone,
      ...(scene && { connectionGeneration: scene.connectionGeneration, generation: scene.generation })
    });
  }

  #between(min: number, max: number): number {
    return min + this.#random() * (max - min);
  }

  #choose(kind: Motion["kind"], context: NeutralContext, now: number) {
    const candidates = [];
    let retry = Infinity;
    for (const motion of this.#motions) {
      if (motion.kind !== kind) continue;
      const weight = neutralMotionWeight(motion, context);
      if (!weight) continue;
      const ready = this.#ready.get(motion) ?? -Infinity;
      if (motion !== this.#pose && ready > now) {
        retry = Math.min(retry, ready);
        continue;
      }
      candidates.push({ motion, weight });
    }
    const pool = candidates.length > 1 ? candidates.filter(x => x.motion !== this.#lastGesture) : candidates;
    let draw = this.#random() * pool.reduce((sum, x) => sum + x.weight, 0);
    for (const { motion, weight } of pool) {
      draw -= weight;
      if (draw < 0) return { choice: motion, retry };
    }
    return { choice: pool.at(-1)?.motion, retry };
  }
}
