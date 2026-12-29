import {
  isCounter, maxObservationAgeUs, parseHandObservation, type HandObservation
} from "./hand-observation";
import { isObject } from "./wire";

export interface HandInput {
  readonly observation: HandObservation;
  readonly motionMirror: boolean;
}

export interface HandStop {
  readonly generation: number;
}

export interface HandAck extends HandStop {
  readonly seq: number;
}

interface Pending {
  readonly observation: HandObservation;
  readonly receivedUs: number;
}

/** One Stage binding. No face sample, calibration, control queue or face ACK is required. */
export class HandDelivery {
  private generation = 0;
  private active = false;
  private motionMirror = false;
  private lastSeq = 0;
  private lastCaptureUs = 0;
  private inFlight: number | undefined;
  private pending: Pending | undefined;

  constructor(
    private readonly write: (input: HandInput) => void,
    private readonly invalidate: (stop: HandStop) => void,
    private readonly nowUs: () => number
  ) {}

  begin(generation: number, motionMirror: boolean): boolean {
    if (!isCounter(generation) || generation <= this.generation) return false;
    this.stop(this.generation);
    this.generation = generation;
    this.motionMirror = motionMirror;
    this.lastSeq = this.lastCaptureUs = 0;
    this.active = true;
    return true;
  }

  stop(generation: number): boolean {
    if (!this.active || generation !== this.generation) return false;
    this.active = false;
    this.inFlight = this.pending = undefined;
    this.invalidate({ generation });
    return true;
  }

  /** transitUs includes A→C IPC delay. Never subtract clocks with different origins. */
  submit(bytes: Uint8Array, transitUs: number): boolean {
    if (!this.active || !isCounter(transitUs, 0)) return false;
    const receivedUs = this.nowUs();
    const sample = parseHandObservation(bytes);
    if (!sample || sample.generation !== this.generation || sample.seq <= this.lastSeq ||
        sample.captureUs < this.lastCaptureUs) return false;
    this.lastSeq = sample.seq;
    this.lastCaptureUs = sample.captureUs;
    this.pending = undefined;
    const ageUs = sample.ageUs + transitUs;
    if (ageUs > maxObservationAgeUs) return false;
    const next = { observation: { ...sample, ageUs }, receivedUs };
    if (this.inFlight === undefined) return this.send(next);
    this.pending = next;
    return true;
  }

  acknowledge(ack: unknown): boolean {
    if (!this.active || !isObject(ack) || Object.keys(ack).length !== 2 ||
        ack.generation !== this.generation || !isCounter(ack.seq) || ack.seq !== this.inFlight) return false;
    this.inFlight = undefined;
    const next = this.pending;
    this.pending = undefined;
    if (next) this.send(next);
    return true;
  }

  private send({ observation, receivedUs }: Pending): boolean {
    const elapsedUs = this.nowUs() - receivedUs;
    const ageUs = observation.ageUs + elapsedUs;
    if (!isCounter(elapsedUs, 0) || ageUs > maxObservationAgeUs) return false;
    this.inFlight = observation.seq;
    this.write({ observation: { ...observation, ageUs }, motionMirror: this.motionMirror });
    return true;
  }
}
