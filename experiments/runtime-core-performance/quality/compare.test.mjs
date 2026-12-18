import assert from "node:assert/strict";
import test from "node:test";
import { assertRetained, differences, fingerprint } from "./compare.mjs";

function sample() {
  const drawables = ["mask", "target"].map((drawableId, index) => ({
    drawableId, index, drawOrder: index, opacity: 0.5, visible: index === 0,
    vertices: [{ x: 0, y: 1 }, { x: 1, y: 2 }]
  }));
  return {
    poseEvaluation: {
      renderFrame: { drawables },
      nextState: { frameIndex: 4, dynamicsGroups: { hair: { particles: [{ x: 0 }] } } }
    },
    scene: {
      drawables: drawables.map(({ vertices, index, ...drawable }) => ({
        ...drawable, stableIndex: index, mesh: { vertices: structuredClone(vertices) },
        ...(index === 1 ? { clipping: { mode: "drawable-alpha-mask-v0", maskDrawableIds: ["mask"] } } : {})
      }))
    }
  };
}

const report = output => ({
  identity: { modelId: "fixture", inputSha256: "a", settingsId: "b" },
  rows: [{ start: 4, frameIndex: 4, ...fingerprint(output) }]
});

test("old results survive new independent outputs and detect aliased writes", () => {
  const old = sample();
  const original = fingerprint(old);
  const next = structuredClone(old);
  next.poseEvaluation.renderFrame.drawables[1].vertices[1].y++;
  assertRetained(old, original, 4);
  next.poseEvaluation.renderFrame = old.poseEvaluation.renderFrame;
  next.poseEvaluation.renderFrame.drawables[0].vertices[0].x++;
  assert.throws(() => assertRetained(old, original, 4), /mutated at 4/);
  next.poseEvaluation.renderFrame.drawables[0].vertices[0].x--;
  assertRetained(old, original, 4);
  next.poseEvaluation.nextState = old.poseEvaluation.nextState;
  next.poseEvaluation.nextState.frameIndex++;
  assert.throws(() => assertRetained(old, original, 4), /mutated at 4/);
});

for (const [name, field, mutate] of [
  ["hidden mesh subpixel change", "vertices", (core) => { core[1].vertices[1].y += 1e-12; }],
  ["signed zero", "vertices", (core) => { core[0].vertices[0].x = -0; }],
  ["stage mesh", "sceneVertices", (_, stage) => { stage[0].mesh.vertices[0].x = 2; }],
  ["visibility flag", "visibility", (core) => { core[1].visible = true; }],
  ["tiny opacity change", "opacity", (_, stage) => { stage[1].opacity += Number.EPSILON; }],
  ["draw order", "order", (core) => { core[0].drawOrder++; }],
  ["stable index", "order", (_, stage) => { stage[0].stableIndex++; }],
  ["mask target", "masks", (_, stage) => { stage[1].clipping.maskDrawableIds[0] = "other"; }],
  ["particle position", "nextState", (_, __, state) => { state.dynamicsGroups.hair.particles[0].x = 1e-17; }]
]) {
  test(`detects intentional difference in ${name}`, () => {
    const output = sample();
    const before = report(output);
    assert.deepEqual(differences(before, report(sample())), []);
    mutate(output.poseEvaluation.renderFrame.drawables, output.scene.drawables, output.poseEvaluation.nextState);
    assert.deepEqual(differences(before, report(output)), [{ start: 4, frameIndex: 4, fields: [field] }]);
  });
}

test("detects mutation of an old public snapshot after a render frame", () => {
  const initial = sample();
  const { poseEvaluation: pose } = initial;
  pose.snapshot = { drawables: pose.renderFrame.drawables, masks: [], drawList: ["mask", "target"] };
  delete pose.renderFrame;
  const old = fingerprint(initial);
  const current = sample();
  current.poseEvaluation.renderFrame.drawables[0].vertices[0].x++;
  assertRetained(initial, old, "packageLoad");
  pose.snapshot.masks.push({ maskRelationId: "unexpected" });
  assert.throws(() => assertRetained(initial, old, "packageLoad"), /mutated at packageLoad/);
});

test("fails closed on missing output, invalid numbers and changed identity", () => {
  const original = report(sample());
  assert.throws(() => differences(original, { ...original, rows: [] }), /frame count/);
  assert.throws(() => differences(original, { ...original, identity: {} }), /identity/);
  const bad = sample();
  bad.poseEvaluation.renderFrame.drawables[0].vertices[0].x = NaN;
  assert.throws(() => fingerprint(bad), /Invalid vertex/);
});
