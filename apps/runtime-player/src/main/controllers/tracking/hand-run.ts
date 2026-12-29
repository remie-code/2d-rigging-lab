import type { HandPreview, HandTrackingStatus } from "../../../preload/hand-tracking-bridge-contract";
import type { HandObservation } from "../../stage/three-d/hand-observation";
import type { ThreeDHandChannel } from "../../stage/three-d/three-d-runtime";
import { MissingHandModelError, type HandNative, type HandNativeSession } from "./hand-native";

export interface HandTarget {
  readonly cameraId: string;
  readonly channel: ThreeDHandChannel;
  readonly mirror: boolean;
}

function previewSide(side: HandObservation["left"]) {
  const xy = (point: HandObservation["left"]["hand"][number]) => point && { x: point.x, y: point.y };
  return { arm: side.arm.map(xy), hand: side.hand.map(xy) };
}

/** At most one camera owner. Retire synchronously, then wait for exit before any new start. */
export class HandRun {
  private generation = 0;
  private target: HandTarget | undefined;
  private session: HandNativeSession | undefined;
  private stopping = Promise.resolve();
  private retry: NodeJS.Timeout | undefined;
  private delay = 1000;
  private preview = false;
  private readonly samples = new Map<number, HandObservation>();

  constructor(
    private readonly native: HandNative,
    private readonly publish: (state: HandTrackingStatus["state"], message: string) => void,
    private readonly display: (frame: HandPreview) => void
  ) {}

  setPreview(enabled: boolean) {
    this.preview = enabled;
    this.samples.clear();
    this.session?.setPreview(enabled);
  }

  private retire() {
    const old = this.generation++;
    clearTimeout(this.retry);
    this.retry = undefined;
    this.samples.clear();
    const current = this.session;
    this.session = undefined;
    if (current) {
      this.target?.channel.stop(old);
      this.stopping = current.stop();
    }
  }

  stop() {
    this.retire();
    this.target = undefined;
    return this.stopping;
  }

  select(target: HandTarget) {
    if (this.target?.channel === target.channel && this.target.cameraId === target.cameraId &&
        this.target.mirror === target.mirror) return;
    this.retire();
    this.target = target;
    this.delay = 1000;
    this.start(target);
  }

  private retryLater(target: HandTarget, message: string) {
    this.retire();
    this.publish("retrying", message);
    this.retry = setTimeout(() => this.start(target), this.delay);
    this.delay = Math.min(10000, this.delay * 2);
  }

  private start(target: HandTarget) {
    const generation = ++this.generation;
    this.publish("starting", "手のトラッキングを開始しています。");
    void this.stopping.then(() => {
      if (generation !== this.generation) return;
      const { cameraId, channel, mirror } = target;
      const retry = () => {
        if (generation === this.generation) this.retryLater(target, "手の入力が遅れています。再接続します。");
      };
      try {
        if (!channel.begin(generation, mirror, retry)) throw new Error("Hand channel unavailable");
        const session = this.native.start({
          id: cameraId, generation,
          onObservation: (bytes, transitUs, observation) => {
            if (generation !== this.generation || !channel.submit(bytes, transitUs)) return;
            // A failed write can synchronously invalidate this generation.
            if (generation !== this.generation) return;
            this.delay = 1000;
            this.publish("running", "手のトラッキング中です。");
            if (!this.preview) return;
            this.samples.set(observation.seq, observation);
            if (this.samples.size > 8) this.samples.delete(this.samples.keys().next().value!);
          },
          onPreview: (preview, seq) => {
            if (generation !== this.generation || !this.preview) return;
            const observation = this.samples.get(seq);
            if (!observation) return;
            this.samples.delete(seq);
            const { width, height, left, right } = observation;
            this.display({ preview, width, height, left: previewSide(left), right: previewSide(right) });
          }
        });
        this.session = session;
        void session.closed.then(reason => {
          if (generation !== this.generation) return;
          if (reason === "camera") {
            this.retryLater(target, "選択したカメラが使えません。同じカメラに再接続します。");
          } else if (reason === "stalled") {
            retry();
          } else {
            void this.stop();
            this.publish("error", reason === "inference"
              ? "手の推定が停止しました。GPU の状態を確認してください。"
              : "手のトラッキングが停止しました。インストールとカメラを確認してください。");
          }
        });
        if (this.preview) session.setPreview(true);
      } catch (error) {
        channel.stop(generation);
        void this.stop();
        this.publish("error", error instanceof MissingHandModelError
          ? error.message : "手のトラッキングを開始できません。インストールを確認してください。");
      }
    });
  }
}
