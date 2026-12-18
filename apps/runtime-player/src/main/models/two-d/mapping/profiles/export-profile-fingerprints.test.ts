import { describe, expect, it } from "vitest";

import type { RuntimeExportLoadedPayload } from "../../../../../preload/runtime-export-bridge-contract";
import { createDynamicsTuningRuntimeExportIdentity } from "../../../../dynamics-tuning-profiles/dynamics-tuning-export-identity";
import { createPhysiologyRuntimeExportIdentity } from "../../../../physiology-profiles/physiology-export-identity";
import { createModelMappingRuntimeExportIdentity } from "./model-mapping-export-identity";
import {
  createModelMappingProfileTestParameter,
  createModelMappingProfileTestPayload
} from "./model-mapping-profile-test-fixtures.test-support";

function exportPayload(
  options: Parameters<typeof createModelMappingProfileTestPayload>[0] = {},
  pixel = [255, 0, 0, 255]
): RuntimeExportLoadedPayload {
  const payload = createModelMappingProfileTestPayload(options);
  return {
    ...payload,
    artifacts: {
      ...payload.artifacts,
      model: {
        ...payload.artifacts.model,
        dynamicsSolver: {
          solverVersion: "runtime-dynamics-chain-v1",
          fixedStepMs: 16.6667,
          resetPolicy: "reset-to-default-parameters-v1"
        },
        dynamicsGroups: []
      }
    },
    texturePage: { ...payload.texturePage, bytes: new Uint8Array(pixel) }
  };
}

describe.each([
  { profile: "mapping", identity: createModelMappingRuntimeExportIdentity },
  { profile: "dynamics", identity: createDynamicsTuningRuntimeExportIdentity },
  { profile: "physiology", identity: createPhysiologyRuntimeExportIdentity }
])("$profile profile fingerprint", ({ identity }) => {
  it("changes with a new source hash even when controls and texture stay the same", () => {
    const before = identity(exportPayload({ packageHash: "sha256:first" }));
    const after = identity(exportPayload({ packageHash: "sha256:second" }));
    expect(after.safePackageId).toBe(before.safePackageId);
    expect(after.fingerprint).not.toBe(before.fingerprint);
  });

  it("changes with the revision alone in the absence of a source hash", () => {
    const before = identity(exportPayload({ packageRevision: 1 }));
    const after = identity(exportPayload({ packageRevision: 2 }));
    expect(after.fingerprint).not.toBe(before.fingerprint);
  });

  it("cannot distinguish texture variants of the same hashless package revision", () => {
    const red = exportPayload();
    const blue = exportPayload({}, [0, 0, 255, 255]);
    expect(blue.texturePage.bytes).not.toEqual(red.texturePage.bytes);
    expect(identity(blue).fingerprint).toBe(identity(red).fingerprint);
  });
});

it("includes direct controls in mapping and dynamics fallback keys only", () => {
  const original = exportPayload();
  const changed = exportPayload({
    parameters: [createModelMappingProfileTestParameter("param_new", "New", "new")]
  });
  for (const identity of [
    createModelMappingRuntimeExportIdentity,
    createDynamicsTuningRuntimeExportIdentity
  ]) {
    expect(identity(changed).fingerprint).not.toBe(identity(original).fingerprint);
  }
  expect(createPhysiologyRuntimeExportIdentity(changed).fingerprint).toBe(
    createPhysiologyRuntimeExportIdentity(original).fingerprint
  );
});
