import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadRuntimeExportDirectory } from "../../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-directory-loader.ts";
import { createEvaluatedRuntimeExportStageRenderInput as evaluate } from "../../../apps/runtime-player/src/runtimes/two-d/renderer/evaluated-runtime-export-stage-scene.ts";
import { RuntimeExportEvaluationCache } from "../../../apps/runtime-player/src/runtimes/two-d/renderer/runtime-export-evaluation-cache.ts";
import { RuntimeExportRuntimeModelInstanceCache } from "../../../apps/runtime-player/src/runtimes/two-d/renderer/runtime-export-runtime-model-instance-cache.ts";
import { defaultRuntimeEvaluationOptions } from "../../../packages/runtime-core/src/runtime-options.ts";
import { readInput } from "../inputs/read.mjs";
import { measure, selectWindow, sha256 } from "./measure.mjs";

const { directory, inputPath, config, deep } = JSON.parse(readFileSync(0, "utf8"));
const input = await readInput(inputPath);
const { payload } = await loadRuntimeExportDirectory(directory);
const revision = payload.summary.packageRevision;
const frames = selectWindow(input, revision, config);
const options = {
  activeVariantSelection: null, effectiveDynamicsTuning: null,
  evaluationCache: new RuntimeExportEvaluationCache(),
  runtimeModelInstanceCache: new RuntimeExportRuntimeModelInstanceCache()
};

// StaticStageCanvasRenderer.setPayload, then applyLatestLiveParameterFrameToRenderInput.
let renderInput = evaluate(payload, { ...options, poseEvaluationMode: "snapshot" });
const result = measure(({ frameIndex, deltaTimeMs, parameterValues }) => {
  renderInput = evaluate(payload, {
    ...options, frameIndex, deltaTimeMs, authoredParameterValues: parameterValues, resetReasons: [],
    ...(deep ? { runtimeCoreProfiling: "deep" } : {})
  });
  return renderInput.evaluationProfile;
}, frames, config.warmup, deep);
const cache = options.runtimeModelInstanceCache.getMetricsSnapshot();
if (cache.runtimeModelInstanceCacheMissCount !== 1 ||
    cache.runtimeModelInstanceCacheHitCount !== frames.length) {
  throw new Error("Expected one cached instance for the entire window");
}

const { paths, texturePages } = payload.artifacts.manifest;
const manifestBytes = readFileSync(join(directory, "runtime-export.json"));
const modelBytes = readFileSync(join(directory, paths.model));
const inputBytes = readFileSync(inputPath);
const modelForInput = { manifest: JSON.parse(manifestBytes), model: JSON.parse(modelBytes) };
if ((input.config?.modelSha256 && input.config.modelSha256 !== sha256(JSON.stringify(modelForInput))) ||
    (input.settingsId && input.settingsId !== sha256(JSON.stringify(input.config))) ||
    (input.inputId && input.inputId !== sha256(JSON.stringify(input.frames))) ||
    JSON.stringify(JSON.parse(inputBytes)) !== JSON.stringify(input)) {
  throw new Error("Input or model does not match the recorded identifiers");
}
const identity = {
  modelId: input.modelId, revision,
  inputId: input.inputId ?? null, settingsId: input.settingsId ?? null,
  manifestSha256: sha256(manifestBytes), modelSha256: sha256(modelBytes),
  atlasSha256: sha256(readFileSync(join(directory, paths.atlas))),
  textureSha256: texturePages[0].digest.hex,
  inputSha256: sha256(inputBytes), evaluationOptions: defaultRuntimeEvaluationOptions(),
  initialization: "default variant/tuning, packageLoad snapshot per window, then render-frame without resets"
};
process.stdout.write(JSON.stringify({ identity, cache, ...result }));
