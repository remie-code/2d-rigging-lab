import type { MotionClip, SpeechMotionSnapshot } from "./speech-motion-assets";
import type { RuntimePlayerMappingTarget } from "../../../../preload/model-mapping-bridge-contract";
import { SpeechMotionPlayback, type NeutralMotion } from "./speech-motion-playback";

type StageYTrack = readonly (readonly [timeMs: number, offsetPx: number])[];
type MotionKey = { readonly generation: number; readonly sectionIndex: number };
export type SpeechMotionRequest = MotionKey & (
  | { readonly op: "begin" | "end" | "cancel" }
  | { readonly op: "play"; readonly clip: MotionClip; readonly parameters?: readonly RuntimePlayerMappingTarget[] }
  | { readonly op: "play"; readonly stageY: StageYTrack }
);

export type MotionCommand = MotionKey & (
  | { readonly op: "begin" | "end" | "cancel" }
  | { readonly op: "play"; readonly performanceId: string; readonly attentionTargetId: string }
  | { readonly op: "play"; readonly stageY: StageYTrack }
);

export function parseMotionCommand(payload: unknown): MotionCommand | null {
  if (typeof payload !== "object" || payload === null) return null;
  const { generation, sectionIndex, op, stageY, performanceId, attentionTargetId } =
    payload as Record<string, unknown>;
  if (Object.keys(payload).some((key) => !["generation", "sectionIndex", "op", "stageY", "performanceId", "attentionTargetId"].includes(key)) ||
      typeof generation !== "number" || !Number.isSafeInteger(generation) || generation < 0 ||
      typeof sectionIndex !== "number" || !Number.isSafeInteger(sectionIndex) || sectionIndex < 0) return null;
  const hasSelection = performanceId !== undefined || attentionTargetId !== undefined;
  if (op === "begin" || op === "end" || op === "cancel") {
    return stageY === undefined && !hasSelection ? { generation, sectionIndex, op } : null;
  }
  if (op !== "play") return null;
  if (!hasSelection) return isStageYTrack(stageY) ? { generation, sectionIndex, op, stageY } : null;
  if (stageY !== undefined || typeof performanceId !== "string" || typeof attentionTargetId !== "string") return null;
  return { generation, sectionIndex, op, performanceId, attentionTargetId };
}

export function parseSpeechMotionRequest(
  payload: unknown,
  selectionUnavailable?: (reason: string) => void,
  snapshot?: SpeechMotionSnapshot
): SpeechMotionRequest | null {
  const command = parseMotionCommand(payload);
  if (!command || !("performanceId" in command)) return command;
  const { generation, sectionIndex, op, performanceId, attentionTargetId } = command;
  const selection = snapshot?.resolve(performanceId, attentionTargetId) ?? { reason: "speech-motion-catalog-unavailable" };
  if ("reason" in selection) {
    selectionUnavailable?.(selection.reason);
    return null;
  }
  return { generation, sectionIndex, op, clip: selection.clip };
}

function isStageYTrack(value: unknown): value is StageYTrack {
  if (!Array.isArray(value) || value.length < 1 || value.length > 64) return false;
  let previousTime = -1;
  for (const point of value) {
    if (!Array.isArray(point) || point.length !== 2) return false;
    const [time, offset] = point;
    if (typeof time !== "number" || !Number.isInteger(time) || time <= previousTime ||
        time > 10_000 || (previousTime === -1 && time !== 0) ||
        typeof offset !== "number" || !Number.isFinite(offset) || Math.abs(offset) > 200) return false;
    previousTime = time;
  }
  return true;
}

type Pose = Record<string, number>;

/** One ordering rule for both bodies, including cancellation of a tail after end. */
export class SpeechMotionCursor {
  #cursor: (MotionKey & { owner: number; played: boolean; ended: boolean; cancelled: boolean }) | null = null;

  accept(request: MotionKey & { op: MotionCommand["op"] }, owner: number): boolean {
    const current = this.#cursor;
    const { generation, sectionIndex, op } = request;
    if (op === "begin") {
      if (current && (owner < current.owner || (owner === current.owner &&
          (generation < current.generation || (generation === current.generation && sectionIndex <= current.sectionIndex))))) {
        return false;
      }
      this.#cursor = { generation, sectionIndex, owner, played: false, ended: false, cancelled: false };
      return true;
    }
    if (!current || current.owner !== owner || current.generation !== generation ||
        current.sectionIndex !== sectionIndex || current.cancelled || (current.ended && op !== "cancel")) return false;
    if (op === "play") {
      if (current.played) return false;
      current.played = true;
    } else {
      current.ended = true;
      current.cancelled = op === "cancel";
    }
    return true;
  }

  disconnect(owner?: number) {
    const current = this.#cursor;
    if (!current || current.cancelled || (owner !== undefined && current.owner !== owner)) return null;
    current.cancelled = true;
    return { owner: current.owner, generation: current.generation, sectionIndex: current.sectionIndex, op: "cancel" as const };
  }
}

export class SpeechMotionState {
  readonly #playback = new SpeechMotionPlayback();
  readonly #cursor = new SpeechMotionCursor();
  #diagnosticStageY = false;

  startNeutral(motion: NeutralMotion, now: number, parameters: readonly RuntimePlayerMappingTarget[]): void {
    this.#playback.startNeutral(motion, now, parameters);
  }

  isSpeechMotionActive(now: number): boolean {
    return this.#playback.isSpeechMotionActive(now);
  }

  isNeutralMotionActive(now: number): boolean {
    return this.#playback.isNeutralMotionActive(now);
  }

  releaseNeutral(now: number): void {
    this.#playback.releaseNeutral(now);
  }

  /** An accepted play can be cancelled again before the next frame. */
  apply(request: SpeechMotionRequest, owner: number, now: number): "played" | undefined {
    if (!this.#cursor.accept(request, owner)) return;
    if (request.op === "begin" || request.op === "cancel") {
      this.#release(now);
    } else if (request.op === "end") {
      if (this.#diagnosticStageY) this.#release(now);
      else this.#playback.end(now);
    } else if (request.op === "play") {
      if ("clip" in request) {
        this.#playback.start(request.clip, now, request.parameters ?? []);
      } else {
        this.#diagnosticStageY = true;
        this.#playback.start({
          entry: "lead-in", durationMs: request.stageY.at(-1)![0], stage: { y: request.stageY }
        }, now, []);
      }
      return "played";
    }
  }

  #release(now: number): void {
    this.#playback.release(now);
    this.#diagnosticStageY = false;
  }

  sampleModelParameters(now: number, base: Pose): Pose {
    return this.#playback.parameters(now, base);
  }

  hasForeground(id: string): boolean {
    return this.#playback.hasForeground(id);
  }

  sampleStageY(now: number): number {
    return this.#playback.stage(now, "y", 0) ?? 0;
  }

  sampleStageScale(now: number): number {
    return this.#playback.stage(now, "scale", 1) ?? 1;
  }

  samplePresenceInput(now: number, channel: "horizontal" | "depth", base: number | null): number | null {
    return this.#playback.stage(now, channel, base) ?? base;
  }

  disconnect(now: number, owner?: number): void {
    if (this.#cursor.disconnect(owner)) this.#release(now);
  }

  clear(): void {
    this.#playback.clear();
    this.#cursor.disconnect();
    this.#diagnosticStageY = false;
  }
}
