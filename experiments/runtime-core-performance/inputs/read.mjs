import { readFile } from "node:fs/promises";

const record = value => value !== null && typeof value === "object" && !Array.isArray(value);

export function validateInput(input) {
  if (typeof input?.modelId !== "string" || !input.modelId.trim() ||
      !Array.isArray(input.frames) || !input.frames.length) {
    throw new Error("Expected modelId and non-empty frames");
  }
  for (const [index, frame] of input.frames.entries()) {
    if (frame?.frameIndex !== index || !Number.isFinite(frame.deltaTimeMs) ||
        frame.deltaTimeMs < 0 || (index === 0 && frame.deltaTimeMs !== 0) ||
        !record(frame.parameterValues) ||
        !Object.entries(frame.parameterValues).every(([id, value]) => id.trim() && Number.isFinite(value))) {
      throw new Error(`Invalid input frame ${index}`);
    }
  }
  return input;
}

export async function readInput(path) {
  return validateInput(JSON.parse(await readFile(path, "utf8")));
}
