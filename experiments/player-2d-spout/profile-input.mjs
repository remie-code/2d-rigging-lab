import { loadRuntimeExportDirectory } from "../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-directory-loader.ts";
import { createEvaluatedRuntimeExportStageRenderInput as evaluate } from "../../apps/runtime-player/src/runtimes/two-d/renderer/evaluated-runtime-export-stage-scene.ts";
import { RuntimeExportEvaluationCache } from "../../apps/runtime-player/src/runtimes/two-d/renderer/runtime-export-evaluation-cache.ts";
import { RuntimeExportRuntimeModelInstanceCache } from "../../apps/runtime-player/src/runtimes/two-d/renderer/runtime-export-runtime-model-instance-cache.ts";

export async function createEvaluator(deep) {
  const { payload } = await loadRuntimeExportDirectory("C:/workspace/remie/rigging/second-rigging-6-sol/runtime-export");
  if (payload.summary.packageRevision !== 2242) throw new Error("Expected r2242");
  const options = {
    activeVariantSelection: null, effectiveDynamicsTuning: null,
    evaluationCache: new RuntimeExportEvaluationCache(),
    runtimeModelInstanceCache: new RuntimeExportRuntimeModelInstanceCache()
  };
  evaluate(payload, { ...options, poseEvaluationMode: "snapshot" });
  return (frameIndex, deltaTimeMs, authoredParameterValues) =>
    evaluate(payload, {
      ...options, frameIndex, deltaTimeMs, authoredParameterValues, resetReasons: [],
      ...(deep ? { runtimeCoreProfiling: "deep" } : {})
    }).evaluationProfile;
}
