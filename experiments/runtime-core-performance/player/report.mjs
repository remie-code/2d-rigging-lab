import { sha256, summarize } from "../bench/measure.mjs";

// Pin the reviewed w0 recordings, including their calibration, mapping and model hash.
export const models = {
  self: {
    directory: "second-rigging-6-sol/runtime-export", revision: 2242,
    periodMs: 95000, offsetMs: 42000,
    inputId: "dbba708e80ccf9c9d3e93966d6da269c2b8e27c3546af30004d15ac186ed8257",
    settingsId: "c5989de61a9de8afc92a42216b13b5c440b4660d0e256e559c9d3e744467986b"
  },
  chappy: {
    directory: "astra-chan/exports/astra-chan-runtime", revision: 844,
    periodMs: 10000, offsetMs: 10000,
    inputId: "84702db50d49e413bbf6d500e3c11ccce61af98fa8d3fcece005ab68f90db36f",
    settingsId: "10d4e88aa874c7b2145b61520272eb194731064d9a1ec117beb0b8857a5ef68d"
  }
};

export function verifyInput(input, revision, artifacts, expected) {
  const { modelId, inputId, settingsId, frames, config } = input;
  const hash = value => sha256(JSON.stringify(value));
  if (revision !== expected.revision || modelId !== expected.modelId ||
      inputId !== expected.inputId || settingsId !== expected.settingsId ||
      inputId !== hash(frames) || settingsId !== hash(config) ||
      config.modelSha256 !== hash(artifacts)) throw new Error("Export or w0 identity mismatch");
  return { modelId, revision, inputId, settingsId, modelSha256: config.modelSha256 };
}

export function report(rows, measureMs) {
  const measured = rows.filter(row => row.completedMs >= 0 && row.completedMs < measureMs);
  if (!rows.some(row => row.completedMs < 0) || measured.length === 0) {
    throw new Error("Missing warmup or measured renders");
  }
  return {
    fps: measured.length * 1000 / measureMs,
    firstCompletedMs: measured[0].completedMs, lastCompletedMs: measured.at(-1).completedMs,
    ...summarize(measured)
  };
}
