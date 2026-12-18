import type { ThreeDInputSample } from "./three-d-runtime";

/** Input never joins the control queue or accumulates a backlog on the socket. */
export class InputDelivery {
  private latest: ThreeDInputSample | undefined;
  private inFlight: number | undefined;
  private timer: NodeJS.Timeout | undefined;
  private lastSample = -1;
  private paused = false;

  constructor(
    private readonly write: (input: ThreeDInputSample & { ageMs: number }) => number,
    private readonly now: () => number,
    private readonly timeoutMs: number,
    private readonly onTimeout?: () => void,
    private readonly onResumed?: () => void
  ) {}

  submit(sample: ThreeDInputSample): void {
    if (!Number.isSafeInteger(sample.sampleSeq) || sample.sampleSeq <= this.lastSample) return;
    this.lastSample = sample.sampleSeq;
    if (this.paused) return;
    if (this.inFlight !== undefined) {
      this.latest = structuredClone(sample);
      return;
    }
    this.send(sample);
  }

  private send(sample: ThreeDInputSample): void {
    const ageMs = Math.max(0, this.now() - sample.observedMs);
    this.inFlight = this.write({ ...sample, ageMs });
    this.timer = setTimeout(() => {
      // Keep the wire slot occupied until its ACK. A late ACK can resume new observations.
      this.suspend();
      this.onTimeout?.();
    }, this.timeoutMs);
  }

  awaitsReply(replyTo: unknown): boolean {
    return this.inFlight !== undefined && replyTo === this.inFlight;
  }

  acknowledge(replyTo: unknown): void {
    if (!this.awaitsReply(replyTo)) {
      throw new Error("Unexpected 3D input acknowledgement");
    }
    clearTimeout(this.timer);
    this.inFlight = undefined;
    const resumed = this.paused;
    this.paused = false;
    if (resumed) this.onResumed?.();
    const next = this.latest;
    this.discardPending();
    if (next) this.send(next);
  }

  discardPending(): void {
    this.latest = undefined;
  }

  suspend(): void {
    clearTimeout(this.timer);
    this.paused = true;
    this.discardPending();
  }
}
