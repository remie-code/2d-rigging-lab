import { loadRuntimeExportDirectory } from "../../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-directory-loader.ts";
import { createEvaluatedRuntimeExportStageRenderInput } from "../../../apps/runtime-player/src/runtimes/two-d/renderer/evaluated-runtime-export-stage-scene.ts";
import { RuntimeExportEvaluationCache } from "../../../apps/runtime-player/src/runtimes/two-d/renderer/runtime-export-evaluation-cache.ts";
import { RuntimeExportRuntimeModelInstanceCache } from "../../../apps/runtime-player/src/runtimes/two-d/renderer/runtime-export-runtime-model-instance-cache.ts";
import { defaultRuntimeEvaluationOptions } from "../../../packages/runtime-core/src/runtime-options.ts";
import { renderSceneToPng } from "../../../packages/render-software/src/render-scene-to-png.ts";

export { loadRuntimeExportDirectory, defaultRuntimeEvaluationOptions };

export function createPlayer(payload) {
  const options = {
    activeVariantSelection: null,
    effectiveDynamicsTuning: null,
    evaluationCache: new RuntimeExportEvaluationCache(),
    runtimeModelInstanceCache: new RuntimeExportRuntimeModelInstanceCache()
  };
  return {
    initial: createEvaluatedRuntimeExportStageRenderInput(payload, {
      ...options, poseEvaluationMode: "snapshot"
    }),
    evaluate: ({ frameIndex, deltaTimeMs, parameterValues }) =>
      createEvaluatedRuntimeExportStageRenderInput(payload, {
        ...options, frameIndex, deltaTimeMs, authoredParameterValues: parameterValues, resetReasons: []
      })
  };
}

export function preview({ scene, modelBounds: { x, y, width, height } }) {
  const outputHeight = 720;
  return renderSceneToPng(scene, {
    stageViewport: { minX: x, minY: y, width, height },
    outputWidth: Math.round(outputHeight * width / height),
    outputHeight
  }).png;
}
