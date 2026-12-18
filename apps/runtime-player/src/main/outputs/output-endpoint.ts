import type { StageOutputSink } from "../stage/stage-output";

export type ConnectOutput = (sink: StageOutputSink) => () => void;

export interface OutputEndpoint {
  start(connectOutput: ConnectOutput, onError: (message: string) => void): Promise<void>;
  // Also cancels an in-flight start. Safe after startup failure and unexpected exit.
  stop(): Promise<void>;
}

export interface Spout2OutputEndpoint extends OutputEndpoint {
  readonly senderName: string;
}
