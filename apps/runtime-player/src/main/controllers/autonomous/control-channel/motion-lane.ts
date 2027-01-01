import { blendMotion, bounded, createMotionCurve, SPEECH_MOTION_RELEASE_MS, type CurveInput } from "./motion-transition";

type Layer = ReturnType<typeof createMotionCurve> & {
  kind: "speech" | "temporary" | "sustained";
  at: number;
  animationEnd: number;
  releaseAt: number;
  holdAfterEnd: number | undefined;
};

type LaneInput = Omit<CurveInput, "from" | "velocity" | "anchor"> & {
  kind: Layer["kind"];
  animationEnd: number;
  releaseAt: number;
  holdAfterEnd: number | undefined;
  velocity: (value: number) => number;
};

// Two slots per controlled axis. A temporary gesture or an expression takes
// the foreground. A sustained posture remains available as its release target.
export class MotionLane {
  #posture: Layer | undefined;
  #foreground: Layer | undefined;
  #range: CurveInput["range"];
  rest = 0;

  get empty(): boolean {
    return !this.#posture && !this.#foreground;
  }

  get hasForeground(): boolean {
    return this.#foreground !== undefined;
  }

  active(now: number): boolean {
    return this.#foreground?.kind === "speech" && now < this.#foreground.releaseAt;
  }

  start(now: number, input: LaneInput): void {
    const { kind, animationEnd, releaseAt, holdAfterEnd, base } = input;
    this.rest = input.rest;
    this.#range = input.range;
    const from = this.sample(now, base) ?? base;
    // Begin each action on the actual sustained pose, even if that pose was
    // authored as a relative adjustment. Only consecutive moves share an anchor.
    const anchor = kind === "sustained" ? this.#posture?.anchor : this.#foreground?.anchor;
    const curve = createMotionCurve({ ...input, from, velocity: input.velocity(from), anchor });
    const layer = { ...curve, kind, at: now, animationEnd, releaseAt, holdAfterEnd };
    if (kind === "sustained") {
      this.#posture = layer;
      this.#foreground = undefined;
    } else {
      this.#foreground = layer;
    }
  }

  end(now: number): void {
    const layer = this.#foreground;
    if (layer?.kind === "speech" && layer.holdAfterEnd !== undefined && now < layer.releaseAt) {
      layer.releaseAt = Math.min(layer.releaseAt, Math.max(now, layer.animationEnd) + layer.holdAfterEnd);
    }
  }

  // Stop the previous action's future keys, including those on axes the new
  // clip doesn't own. Freeze the underlying posture separately, never a blink.
  interrupt(now: number, base: number): void {
    if (this.#posture) {
      const layer = this.#posture;
      if (layer.releaseAt === Infinity) {
        layer.animationEnd = Math.min(now, layer.animationEnd);
      } else {
        this.#release(layer, now, base);
      }
    }
    if (this.#foreground) this.#release(this.#foreground, now, base);
  }

  // Start the hand-off at the visible gaze, whether or not the next clip
  // drives it. Only a persistent gaze remains underneath this short release.
  resumeVisibleGaze(now: number, base: number, visibility: number): void {
    const current = this.sample(now, base);
    if (current === undefined) return;
    const from = this.rest + (current - this.rest) * visibility;
    if (this.#posture?.releaseAt !== Infinity) this.#posture = undefined;
    this.#foreground = {
      kind: "temporary", at: now, animationEnd: now, releaseAt: now, holdAfterEnd: undefined,
      sample: () => from, anchor: this.#foreground?.anchor, releaseMs: SPEECH_MOTION_RELEASE_MS
    };
  }

  release(now: number, base: number, neutral: boolean): void {
    if (neutral && this.#posture) this.#release(this.#posture, now, base);
    if (this.#foreground && (this.#foreground.kind === "temporary") === neutral) {
      this.#release(this.#foreground, now, base);
    }
  }

  #release(layer: Layer, now: number, base: number): void {
    if (now >= layer.releaseAt && layer.releaseMs <= SPEECH_MOTION_RELEASE_MS) return;
    const value = this.#sample(layer, now,
      layer === this.#foreground ? this.#sample(this.#posture, now, base, base) ?? base : base, base);
    if (value === undefined) return;
    layer.sample = () => value;
    layer.releaseAt = now;
    layer.releaseMs = SPEECH_MOTION_RELEASE_MS;
    layer.holdAfterEnd = undefined;
  }

  #sample(layer: Layer | undefined, now: number, target: number, base: number): number | undefined {
    if (!layer || now >= layer.releaseAt + layer.releaseMs) return undefined;
    const elapsed = Math.max(0, Math.min(now, layer.animationEnd) - layer.at);
    const value = bounded(layer.sample(elapsed, base), this.#range);
    return now < layer.releaseAt ? value : blendMotion(value, target, (now - layer.releaseAt) / layer.releaseMs);
  }

  sample(now: number, base: number): number | undefined {
    const posture = this.#sample(this.#posture, now, base, base);
    if (posture === undefined) this.#posture = undefined;
    const foreground = this.#sample(this.#foreground, now, posture ?? base, base);
    if (foreground === undefined) this.#foreground = undefined;
    return foreground ?? posture;
  }
}
