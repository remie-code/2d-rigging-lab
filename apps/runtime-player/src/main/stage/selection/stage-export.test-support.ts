import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { RUNTIME_EXPORT_RAW_RGBA_MEDIA_TYPE } from "@private-2d-rigging-lab/package-format";

// Minimal, real directory export for the production loader. No editor files or profiles.
export async function writeStageExport(directory: string, packageId = "pkg_x", packageRevision = 1) {
  const bytes = new Uint8Array(16);
  const size = { width: 2, height: 2 };
  const bounds = { x: 0, y: 0, ...size };
  const canvas = { coordinateSystem: "canvas-y-down-v1", size, bounds };
  const sourcePackage = { packageId, packageDisplayName: "X", packageRevision };
  const reference = {
    pageId: "atlas_page_0", path: "assets/textures/atlas_page_0.raw-rgba",
    ...size, pixelFormat: "rgba8"
  };
  const page = {
    ...reference, textureId: "tex_atlas_page_0", mediaType: RUNTIME_EXPORT_RAW_RGBA_MEDIA_TYPE,
    byteLength: bytes.length, binaryAssetId: "bin_atlas_page_0",
    digest: { algorithm: "sha256", hex: createHash("sha256").update(bytes).digest("hex") }
  };
  const renderAssumptions = {
    transparentBackground: true, pixelFormat: "rgba8", alphaMode: "straight-alpha-v1",
    colorSpace: "srgb-v1", textureFiltering: "linear-v1", blendMode: "source-over-v1",
    masking: { clippingMode: "alpha-mask-v1", coordinateSpace: "canvas-y-down-v1", maskChannels: "alpha-v1" },
    dynamics: { solverVersion: "runtime-dynamics-chain-v1", fixedStepMs: 1000 / 60, resetPolicy: "reset-to-default-parameters-v1" }
  };
  const common = { sourcePackage, canvas, modelBounds: bounds, renderAssumptions };
  const manifest = {
    ...common, schemaVersion: "runtime-export-manifest-v0", exportFormatVersion: "runtime-export-v0",
    createdAt: "2026-06-20T00:00:00.000Z",
    paths: { manifest: "runtime-export.json", model: "runtime/model.json", atlas: "runtime/atlas.json", texturePages: [page.path] },
    texturePages: [page],
    requiredCapabilities: [
      "directory-runtime-export-v0", "raw-rgba8-texture-pages-v1", "materialized-atlas-uvs-v1",
      "transparent-background-v1", "alpha-mask-clipping-v1", "dynamics-chain-solver-v1"
    ]
  };
  const ids = { meshId: "mesh_body", drawableId: "draw_body" };
  const texture = { pageId: page.pageId, path: page.path, placementId: "atlas_place_body" };
  const model = {
    ...common, schemaVersion: "runtime-export-model-v0", texturePages: [reference], parameters: [],
    inputManifest: { externalInputParameterIds: [], computedDynamicsOutputParameterIds: [], hiddenDirectControlParameterIds: [] },
    drawables: [{ ...ids, displayName: "Body", partId: "part_root", includeReason: "runtime-target-v1",
      visible: true, opacity: 1, baseDrawOrder: 0, bounds, texture }],
    meshes: [{ ...ids, vertices: [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 2 }],
      atlasUvs: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }], uvSpace: "atlas-normalized-v1",
      triangles: [[0, 1, 2]], vertexStableIds: ["v0", "v1", "v2"], bounds, texture }],
    drawOrder: [{ drawableId: ids.drawableId, drawOrder: 0 }], masks: [], rigControls: [], keyforms: [],
    dynamicsSolver: renderAssumptions.dynamics, dynamicsGroups: []
  };
  const atlas = {
    schemaVersion: "runtime-export-atlas-v0",
    sourceSignature: { schemaVersion: "texture-atlas-source-signature-v1", inputVersion: "atlas-source-inputs-v1",
      algorithmId: "stable-json-fnv1a32-v1", digest: "fnv1a32:0123abcd",
      boundDrawableIds: [ids.drawableId], packableDrawableIds: [ids.drawableId] },
    settings: { algorithmId: "single-page-shelf-v1", pageWidth: 2, pageHeight: 2, paddingPixels: 0,
      edgeExtrusion: { enabled: true, pixels: 0 } },
    pages: [page],
    placements: [{ ...ids, placementId: texture.placementId, pageId: page.pageId,
      originalTextureId: "tex_body", atlasTextureId: page.textureId, sourceTextureSize: size,
      sourceRectPixels: bounds, contentRectPixels: bounds, paddedRectPixels: bounds,
      uvRect: { topLeft: { x: 0, y: 0 }, bottomRight: { x: 1, y: 1 } },
      hiddenAtApply: false, hiddenReasons: [], runtimeTexturePagePath: page.path }]
  };
  await mkdir(path.join(directory, "runtime"), { recursive: true });
  await mkdir(path.join(directory, "assets", "textures"), { recursive: true });
  await writeFile(path.join(directory, manifest.paths.manifest), JSON.stringify(manifest));
  await writeFile(path.join(directory, manifest.paths.model), JSON.stringify(model));
  await writeFile(path.join(directory, manifest.paths.atlas), JSON.stringify(atlas));
  await writeFile(path.join(directory, page.path), bytes);
}
