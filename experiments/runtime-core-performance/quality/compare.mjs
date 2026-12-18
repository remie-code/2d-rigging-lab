import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

export const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

// JSON round-trips finite doubles except signed zero. Preserve it and optional
// undefined fields explicitly, and reject invalid numbers instead of hashing null.
export const digest = value => sha256(JSON.stringify(value, (_, item) => {
  if (typeof item === "number" && !Number.isFinite(item)) throw new Error("Non-finite output");
  if (Object.is(item, -0)) return { $number: "-0" };
  if (item === undefined) return { $undefined: true };
  return item;
}));

function vertices(drawables) {
  // Include boundaries so two meshes cannot trade vertices undetected.
  const length = drawables.reduce((n, d) => n + 1 + 2 * d.vertices.length, 0);
  const values = new Float64Array(length);
  let i = 0;
  for (const drawable of drawables) {
    values[i++] = drawable.vertices.length;
    for (const { x, y } of drawable.vertices) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error("Invalid vertex");
      values[i++] = x;
      values[i++] = y;
    }
  }
  return sha256(values);
}

export function fingerprint({ scene, poseEvaluation: { snapshot, renderFrame, nextState } }) {
  const core = (renderFrame ?? snapshot).drawables;
  const stage = scene.drawables;
  if (!core.length || stage.length !== core.length) throw new Error("Missing drawables");
  return {
    drawables: core.length,
    vertexCount: core.reduce((n, d) => n + d.vertices.length, 0),
    clipped: stage.filter(d => d.clipping !== undefined).length,
    vertices: vertices(core),
    sceneVertices: vertices(stage.map(d => d.mesh)),
    visibility: digest([core.map(d => d.visible), stage.map(d => d.visible)]),
    opacity: digest([core.map(d => d.opacity), stage.map(d => d.opacity)]),
    order: digest([
      core.map(d => [d.drawableId, d.index, d.drawOrder, d.baseDrawOrder, d.evaluatedDrawOrder]),
      stage.map(d => [d.drawableId, d.stableIndex, d.drawOrder]),
      snapshot?.drawList
    ]),
    masks: digest([snapshot?.masks, stage.map(d => [d.drawableId, d.clipping])]),
    nextState: digest(nextState)
  };
}

export function assertRetained(result, original, label) {
  if (!isDeepStrictEqual(fingerprint(result), original)) {
    throw new Error(`Previously returned output mutated at ${label}`);
  }
}

export function differences(expected, actual) {
  if (!isDeepStrictEqual(expected.identity, actual.identity)) throw new Error("Incompatible identity");
  if (expected.rows.length !== actual.rows.length || !actual.rows.length) throw new Error("Invalid frame count");
  const mismatches = [];
  for (const [i, row] of actual.rows.entries()) {
    const before = expected.rows[i];
    const fields = [...new Set([...Object.keys(before), ...Object.keys(row)])]
      .filter(field => !isDeepStrictEqual(before[field], row[field]));
    if (fields.length) mismatches.push({ start: row.start, frameIndex: row.frameIndex, fields });
  }
  return mismatches;
}
