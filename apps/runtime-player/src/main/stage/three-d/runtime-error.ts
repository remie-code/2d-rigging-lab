const reasons = {
  MODEL_MISSING: "A required 3D model file is missing.",
  MODEL_INVALID: "The 3D model data is invalid.",
  MODEL_INCOMPATIBLE: "The 3D model is incompatible with this runtime.",
  MODEL_CHANGED: "The selected 3D model changed before loading.",
  MODEL_LOAD: "The 3D model could not be loaded.",
  RENDER_FAILED: "The 3D runtime could not render the model.",
  OUTPUT_CONFLICT: "The requested 3D output name is already in use.",
  OUTPUT_FAILED: "The 3D output operation failed.",
  IPC_INVALID: "The 3D runtime rejected an IPC message.",
  INPUT_INVALID: "The 3D runtime rejected the tracking input.",
  FRAME_FAILED: "The 3D runtime could not apply the output frame.",
  RUNTIME_FAILED: "The 3D runtime reported a failure."
};

export type ThreeDRuntimeErrorCode = keyof typeof reasons;

/** Only local diagnostics may reach Stage. Child text can include paths or raw observations. */
export class ThreeDRuntimeError extends Error {
  readonly code: ThreeDRuntimeErrorCode;

  constructor(childCode: string) {
    const code = Object.hasOwn(reasons, childCode) ? childCode as ThreeDRuntimeErrorCode : "RUNTIME_FAILED";
    super(`[${code}] ${reasons[code]}`);
    this.name = "ThreeDRuntimeError";
    this.code = code;
  }
}
