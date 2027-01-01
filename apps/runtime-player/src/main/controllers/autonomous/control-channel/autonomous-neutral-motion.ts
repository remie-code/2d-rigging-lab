import type { RuntimePlayerMappingSlot, RuntimePlayerMappingTarget } from "../../../../preload/model-mapping-bridge-contract";
import type { NeutralChannelState, NeutralSnapshot } from "./channel-neutral-state";
import type { GazeChannelState } from "./channel-gaze-state";
import type { RuntimePlayerControlChannelDiagnosticSink } from "./fire-diagnostics";
import { reservedForLipSync, semanticAxis } from "./motion-transition";
import type { NeutralContext } from "./neutral-context";
import { neutralMotionWeight, type NeutralMotionAsset, type NeutralMotionSnapshot } from "./neutral-motion-assets";
import { speechMotionModelIssue } from "./speech-motion-assets";
import type { SpeechMotionState } from "./speech-motion-state";

export type NeutralMotionOptions = {
  readonly snapshot: NeutralMotionSnapshot;
  readonly channel: NeutralChannelState;
  readonly gaze?: GazeChannelState;
  readonly random?: () => number;
  readonly diagnosticSink?: RuntimePlayerControlChannelDiagnosticSink;
};

const standalone: NeutralContext = { attention: "none", focus: "normal", participation: "neither" };

// Playback also skips mouth aliases outside the model's mapped lip-sync slots.
// A clip with only such controls would otherwise produce a spurious observation.
function hasPlayableControl({ clip }: NeutralMotionAsset, parameters: readonly RuntimePlayerMappingTarget[]): boolean {
  if (Object.keys(clip.stage ?? {}).length) return true;
  return [...Object.keys(clip.tracks ?? {}), ...Object.keys(clip.fixed ?? {})].some(id =>
    !reservedForLipSync(id, semanticAxis(id, parameters.find(target => target.parameterId === id))));
}

/** One lifetime per loaded model. No independent timer or pending gestures. */
export class AutonomousNeutralMotion {
  readonly #options: NeutralMotionOptions;
  readonly #motion: SpeechMotionState;
  readonly #parameters: readonly RuntimePlayerMappingTarget[];
  readonly #assets: readonly NeutralMotionAsset[];
  readonly #random: () => number;
  readonly #ready = new Map<NeutralMotionAsset, number>();
  #previous: NeutralSnapshot | null | undefined;
  #pose: NeutralMotionAsset | undefined;
  #lastTemporary: NeutralMotionAsset | undefined;
  #lastWasTemporary = false;
  #poseInterrupted = false;
  #afterSpeech = false;
  #poseAt = Infinity;
  #temporaryAt = Infinity;
  #readyAt = -Infinity;

  constructor(
    options: NeutralMotionOptions,
    motion: SpeechMotionState,
    parameters: readonly RuntimePlayerMappingTarget[],
    slots: readonly RuntimePlayerMappingSlot[]
  ) {
    this.#options = options;
    this.#motion = motion;
    this.#parameters = parameters;
    this.#random = options.random ?? Math.random;
    this.#assets = options.snapshot.motions.filter(asset => {
      const issue = speechMotionModelIssue(asset.clip, parameters, slots) ??
        (hasPlayableControl(asset, parameters) ? null : "No controls outside lip sync.");
      if (issue) options.diagnosticSink?.record({
        event: "neutral_motion.assets", neutralMotionAssetDiagnostic: asset.id + ": " + issue
      });
      return !issue;
    });
  }

  speechStarted(interrupted: boolean): void {
    // A play freezes a moving posture, but leaves a settled posture under the
    // expression. Only the former needs another start to reach the same goal.
    if (interrupted && !this.#lastWasTemporary) this.#poseInterrupted = true;
    this.#afterSpeech = true;
  }

  advance(now: number): void {
    if (!this.#assets.length) return;
    const current = this.#options.channel.current;
    const context = current?.context ?? standalone;
    const previous = this.#previous;
    this.#previous = current;
    if (previous === undefined || previous?.connectionGeneration !== current?.connectionGeneration ||
        previous?.generation !== current?.generation) {
      // Even a clear + set between ticks must retire every axis of the old
      // posture. Let its 400 ms release finish before anchoring a new one.
      if (previous !== undefined) this.#motion.releaseNeutral(now);
      this.#pose = undefined;
      this.#poseInterrupted = false;
      this.#readyAt = this.#poseAt = now + this.#between(450, 1200);
      this.#temporaryAt = Infinity;
    } else if (previous && current && current !== previous) {
      const old = previous.context;
      if (old.attention !== context.attention || old.focus !== context.focus) {
        this.#poseAt = now + this.#between(450, 1200);
        if (old.focus !== context.focus) this.#temporaryAt = Infinity;
      } else if (old.participation !== context.participation &&
          (!this.#pose || !neutralMotionWeight(this.#pose, context))) {
        // Speaker changes inform the next choice. Do not swivel on every turn.
        this.#poseAt = Math.min(this.#poseAt, now + this.#between(4000, 8000));
      }
    }
    if (now < this.#readyAt || this.#motion.isSpeechMotionActive(now) || this.#motion.isNeutralMotionActive(now)) return;
    if (this.#afterSpeech) {
      this.#afterSpeech = false;
      this.#poseAt = now;
      this.#temporaryAt = Infinity;
    }
    const pace = context.focus === "focused" ? 1.7 : 1;
    if (now >= this.#poseAt) {
      const { choice, retry } = this.#choose("sustained", context, now);
      this.#poseAt = choice ? now + pace * this.#between(45_000, 90_000) : retry;
      if (choice && (choice !== this.#pose || this.#poseInterrupted)) {
        // Release omitted axes as well. The new lanes still read the visible
        // values at this instant, before the first step of that release.
        if (this.#pose) this.#motion.releaseNeutral(now);
        this.#pose = choice;
        this.#poseInterrupted = false;
        this.#start(choice, current, now);
        return;
      }
      if (!choice && this.#pose && !neutralMotionWeight(this.#pose, context)) {
        this.#motion.releaseNeutral(now);
        this.#pose = undefined;
        this.#poseInterrupted = false;
        this.#temporaryAt = Infinity;
      }
    }
    if (this.#temporaryAt === Infinity || now >= this.#temporaryAt) {
      if (now >= this.#temporaryAt && this.#random() < 0.65) {
        const { choice } = this.#choose("temporary", context, now);
        if (choice) {
          this.#lastTemporary = choice;
          this.#start(choice, current, now);
          return;
        }
      }
      this.#temporaryAt = now + pace * this.#between(8000, 16_000);
    }
  }

  #between(min: number, max: number): number {
    return min + this.#random() * (max - min);
  }

  #choose(mode: NeutralMotionAsset["mode"], context: NeutralContext, now: number) {
    let retry = Infinity;
    const candidates = [];
    for (const asset of this.#assets) {
      if (asset.mode !== mode) continue;
      const weight = neutralMotionWeight(asset, context);
      if (!weight) continue;
      const ready = this.#ready.get(asset) ?? -Infinity;
      // Keeping a settled pose is a rest, even during its cooldown.
      if (now < ready && (asset !== this.#pose || this.#poseInterrupted)) {
        retry = Math.min(retry, ready);
        continue;
      }
      candidates.push({ asset, weight });
    }
    const pool = candidates.length > 1 ? candidates.filter(({ asset }) => asset !== this.#lastTemporary) : candidates;
    let draw = this.#random() * pool.reduce((sum, entry) => sum + entry.weight, 0);
    for (const { asset, weight } of pool) {
      draw -= weight;
      if (draw < 0) return { choice: asset, retry };
    }
    return { choice: pool.at(-1)?.asset, retry };
  }

  #start(asset: NeutralMotionAsset, current: NeutralSnapshot | null, now: number): void {
    this.#motion.startNeutral(asset, now, this.#parameters);
    this.#lastWasTemporary = asset.mode === "temporary";
    this.#ready.set(asset, now + Math.max(asset.cooldownMs, this.#lastWasTemporary ? 30_000 : 0));
    this.#temporaryAt = Infinity;
    current?.reportGesture(asset.id);
    this.#options.diagnosticSink?.record({
      event: "neutral.gesture", gestureId: asset.id, mode: asset.mode,
      neutralContext: current?.context ?? standalone,
      ...(current && { connectionGeneration: current.connectionGeneration, generation: current.generation })
    });
  }
}
