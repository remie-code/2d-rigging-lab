import type { RuntimePlayerMappingSlot } from "../../../../preload/model-mapping-bridge-contract";
import type { GazeChannelState, ScreenGaze as ScreenPoint } from "../../../controllers/autonomous/control-channel/channel-gaze-state";

type Pose = Record<string, number>;
type Point = { x: number; y: number };

// Delay the observed target, not the authored posture or the blink underneath it.
const eyeDelayMs = 160;
const headDelayMs = 340;

function follow(value: number, target: number, elapsed: number, tau: number): number {
  const next = target + (value - target) * Math.exp(-elapsed / tau);
  return target === 0 && Math.abs(next) < 0.001 ? 0 : next;
}

/** Per-model response. Keep offsets out of the playback history and relative pose anchors. */
export class ScreenGaze {
  readonly #slots: Map<string, RuntimePlayerMappingSlot>;
  readonly #pending: { at: number; point: ScreenPoint }[] = [];
  readonly #eyes: Point = { x: 0, y: 0 };
  readonly #head: Point = { x: 0, y: 0 };
  #last: number | undefined;
  #epoch = -1;

  constructor(readonly source: Pick<GazeChannelState, "sample" | "epoch">, slots: readonly RuntimePlayerMappingSlot[]) {
    this.#slots = new Map(slots.filter(s => s.enabled && s.target).map(s => [s.slotId, s]));
  }

  apply(now: number, pose: Pose, owned: (id: string, slot: string) => boolean): Pose {
    const point = this.source.sample(now);
    const elapsed = now - (this.#last ?? now);
    this.#last = now;
    const blocked = ["gaze-horizontal", "gaze-vertical", "head-horizontal", "head-vertical"].some(slot => {
      const target = this.#slots.get(slot)?.target;
      return target && owned(target.parameterId, slot);
    });
    if (this.#epoch !== this.source.epoch || !point || blocked || elapsed < 0) {
      this.#pending.length = 0;
      this.#epoch = this.source.epoch;
    }
    if (point && !blocked && this.#pending.at(-1)?.point !== point) this.#pending.push({ at: now, point });
    while (this.#pending.length > 1 && this.#pending[1]!.at <= now - headDelayMs) this.#pending.shift();
    const advance = (position: Point, delay: number, tau: number) => {
      let target: ScreenPoint | undefined;
      for (const item of this.#pending) {
        if (item.at > now - delay) break;
        target = item.point;
      }
      const x = target ? (2 * target.x - 1) * target.strength : 0;
      const y = target ? (1 - 2 * target.y) * target.strength : 0;
      const step = Math.max(0, elapsed);
      position.x = follow(position.x, x, step, target ? tau : 55);
      position.y = follow(position.y, y, step, target ? tau : 55);
    };
    advance(this.#eyes, eyeDelayMs, 40);
    advance(this.#head, headDelayMs, 240);
    if (!this.#eyes.x && !this.#eyes.y && !this.#head.x && !this.#head.y) return pose;

    const result = { ...pose };
    const offset = (slotId: string, amount: number) => {
      const slot = this.#slots.get(slotId);
      if (!slot?.target || amount === 0) return;
      const { parameterId, min, max, default: rest } = slot.target;
      const delta = amount * (slot.invert ? -1 : 1) * slot.strength;
      const value = (pose[parameterId] ?? rest) + delta * (delta > 0 ? max - rest : rest - min);
      result[parameterId] = Math.max(min, Math.min(max, value));
    };
    const lid = (side: string) => {
      const target = this.#slots.get("eye-blink-" + side)?.target;
      return target ? pose[target.parameterId] ?? target.default : undefined;
    };
    const left = lid("left"), right = lid("right");
    const visible = Math.min(1, Math.max(0, (Math.max(left ?? right ?? 1, right ?? left ?? 1) - 0.04) / 0.31));
    // As the head catches up the eyes give back part of their initial excursion.
    offset("gaze-horizontal", visible * (0.76 * this.#eyes.x - 0.11 * this.#head.x));
    offset("gaze-vertical", visible * (0.72 * this.#eyes.y - 0.10 * this.#head.y));
    offset("head-horizontal", 0.16 * this.#head.x);
    offset("head-vertical", 0.12 * this.#head.y);
    return result;
  }
}
