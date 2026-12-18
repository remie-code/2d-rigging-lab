import type { RuntimePlayerMappingRuntimeExportRef } from "../preload/model-mapping-bridge-contract";

// A slot/group name may also exist on the new model. Validate the displayed
// export, including reloads of the same package, at the point of mutation.
export function assertMotionExport(expected: unknown, current: RuntimePlayerMappingRuntimeExportRef | null) {
  const target = expected as Partial<RuntimePlayerMappingRuntimeExportRef> | null;
  if (!current || !target || target.packageId !== current.packageId ||
    target.packageRevision !== current.packageRevision || target.loadedAtIso !== current.loadedAtIso) {
    throw new Error("調整するモデルが変わりました。現在のモデルでやり直してください。");
  }
}
