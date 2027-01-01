import { HandDelivery, type HandInput } from "./hand-delivery";
import type { RuntimeChild } from "./runtime-child";
import type { ThreeDHandChannel } from "./three-d-runtime";

/** A lost or invalid hand ACK must never fail a control request or the face stream. */
export class HandTransport implements ThreeDHandChannel {
  private readonly delivery = new HandDelivery(
    input => this.send(input),
    stop => {
      this.cancelDeadline();
      // The socket may already be closed during session teardown.
      try { this.child.send("handStop", stop); } catch { /* RuntimeChild owns disconnects. */ }
    },
    () => Number(process.hrtime.bigint() / 1000n)
  );
  private closed = false;
  private generation = 0;
  private onTimeout: (() => void) | undefined;
  private pending: { replyTo: number; timer: NodeJS.Timeout } | undefined;

  constructor(
    private readonly child: Pick<RuntimeChild, "send">, private readonly timeoutMs: number,
    private readonly claim: () => boolean = () => true
  ) {}

  begin(generation: number, motionMirror: boolean, onTimeout: () => void): boolean {
    if (this.closed || !this.claim() || !this.delivery.begin(generation, motionMirror)) return false;
    this.generation = generation;
    this.onTimeout = onTimeout;
    return true;
  }

  submit(bytes: Uint8Array, transitUs: number): boolean {
    // A synchronous socket failure can retire the generation during submit.
    return this.delivery.submit(bytes, transitUs) && this.onTimeout !== undefined;
  }

  stop(generation: number): boolean {
    if (!this.delivery.stop(generation)) return false;
    this.onTimeout = undefined;
    return true;
  }

  close(): void {
    this.closed = true;
    this.stop(this.generation);
  }

  private cancelDeadline(): void {
    clearTimeout(this.pending?.timer);
    this.pending = undefined;
  }

  private send(input: HandInput): void {
    this.cancelDeadline();
    const { generation } = input.observation;
    const expire = () => {
      const notify = this.onTimeout;
      if (this.stop(generation)) notify?.();
    };
    try {
      const replyTo = this.child.send("handInput", input);
      this.pending = { replyTo, timer: setTimeout(expire, this.timeoutMs) };
    } catch {
      expire();
    }
  }

  acknowledge(replyTo: unknown, ack: unknown): void {
    const pending = this.pending;
    if (!pending || pending.replyTo !== replyTo) return;
    // acknowledge can send the newest waiting observation synchronously.
    if (this.delivery.acknowledge(ack) && pending === this.pending) this.cancelDeadline();
  }
}
