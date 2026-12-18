import assert from "node:assert/strict";
import test from "node:test";
import { contain, project2D, project3D, readFrame, readView } from "./frame.mjs";

const frame = (logicalWidth, pixelWidth = logicalWidth, pixelHeight = 1920) =>
  ({ logicalWidth, logicalHeight: 1920, pixelWidth, pixelHeight });
const legacy = { coordinateSpace: "stage-viewport-px-v1", zoomScale: 1.25, pan: { x: 185, y: -320 } };
const view = { coordinateSpace: "stage-frame-center-v2", zoomScale: 1.25, pan: { x: 320, y: -80 } };
const bounds = { x: -467, y: -550, width: 1134, height: 1500 }; // Center (100, 200), old fit 0.8.

function checkPoint(actual, x, y) {
  assert.ok(Math.abs(actual.x - x) < 1e-8 && Math.abs(actual.y - y) < 1e-8,
    `expected (${x}, ${y}), got (${actual.x}, ${actual.y})`);
}

test("only missing frames default, dimensions must be integral, proportional and in budget", () => {
  assert.deepEqual(readFrame(), frame(1080));
  for (const value of [frame(1081), frame(1920, 1, 1), frame(1620, 1080, 1280),
    frame(1920, 2880, 2880), frame(3840)]) {
    assert.deepEqual(readFrame(value), value);
  }
  for (const value of [null, {}, frame(1079), frame(3841), frame(1152.5, 461, 768),
    { ...frame(1080, 1080, 1919), logicalHeight: 1919 }, frame(1620, 1080, 1281),
    frame(1920, 0, 0), frame(1080, 4.5, 8), frame(1920, 2881, 2881), frame(3840, 4098, 2049)]) {
    assert.throws(() => readFrame(value));
  }
});

test("v1 migration preserves old Spout2 positions and runs once", () => {
  const migrated = readView(legacy);
  assert.deepEqual(migrated, view);
  assert.deepEqual(readView(migrated), view);
  const oldOutput = contain(readFrame());
  // Old upper-left origin: ((540, 960) + 0.8 * (point - center)) * 1.25 + (185, -320).
  checkPoint(oldOutput.toSurface(project2D(bounds, migrated, { x: 250, y: -400 })), 1010, 280);
  const tall = { x: -500, y: -1008, width: 1000, height: 2016 }; // Height limits the fit to 0.8.
  checkPoint(project2D(tall, migrated, { x: 100, y: 200 }), 420, 120);
  assert.deepEqual(readView({ ...legacy, zoomScale: 0.5 }).pan, { x: -85, y: -800 });
  for (const invalid of [{ ...view, coordinateSpace: "unknown" }, { ...view, zoomScale: 0 },
    { ...view, pan: { x: NaN, y: 0 } }]) assert.throws(() => readView(invalid));
});

// Rotate face endpoints (−50, −400), (250, −400) about the neck (100, 0), cos=0.8, sin=0.6.
const left = { x: 220, y: -410 };
const right = { x: 460, y: -230 };

test("widening reveals the tilted face without changing its size or vertical framing", () => {
  const a = project2D(bounds, view, left);
  const b = project2D(bounds, view, right);
  checkPoint(a, 440, -690);
  checkPoint(b, 680, -510);
  for (const width of [1080, 1260, 1440, 1620]) {
    const output = contain(frame(width));
    checkPoint(output.toSurface(a), width / 2 + 440, 270);
    checkPoint(output.toSurface({ x: -540, y: 0 }), (width - 1080) / 2, 960);
    if (width < 1360) assert.equal(output.toSurface(b), null);
    else checkPoint(output.toSurface(b), width / 2 + 680, 450);
  }
  const reduced = contain(frame(1620, 1080, 1280));
  checkPoint(reduced.toSurface(a), 1250 * 2 / 3, 180);
  checkPoint(reduced.toSurface(b), 1490 * 2 / 3, 300);
});

test("wide and tall surfaces clip at the frame and invert drag and cursor zoom", () => {
  for (const [width, height, clip, outside] of [
    [1280, 960, { x: 235, y: 0, width: 810, height: 960 }, { x: 234, y: 480 }],
    [405, 800, { x: 0, y: 160, width: 405, height: 480 }, { x: 200, y: 641 }]
  ]) {
    const surface = contain(frame(1620, 1080, 1280), width, height);
    assert.deepEqual(surface.clip, clip);
    assert.equal(surface.toLogical(outside), null);
    assert.deepEqual(surface.zoomAt(view, outside, 2), view);
    checkPoint(surface.toSurface({ x: -810, y: -960 }), clip.x, clip.y);
    assert.equal(surface.toSurface({ x: 811, y: 0 }), null);
    const anchor = surface.toSurface(project2D(bounds, view, left));
    checkPoint(surface.toLogical(anchor), 440, -690);
    const moved = surface.drag(view, { x: 20, y: -12 });
    checkPoint(surface.toSurface(project2D(bounds, moved, left)), anchor.x + 20, anchor.y - 12);
    const zoomed = surface.zoomAt(view, anchor, 2);
    assert.equal(zoomed.zoomScale, 2);
    checkPoint(surface.toSurface(project2D(bounds, zoomed, left)), anchor.x, anchor.y);
  }
  const fractional = contain(frame(1620), 501, 1200);
  const edge = fractional.toLogical(fractional.clip);
  checkPoint(fractional.toSurface(edge), 0, 303 + 1 / 9);
});

test("fixed frontal 3D projection preserves vertical FOV and screen pan at multiple depths", () => {
  // Reference positions in logical units from the 28.6° vertical FOV and yaw 180°.
  for (const target of [frame(1080), frame(1620, 1080, 1280), frame(3840)]) {
    for (const [point, x, y] of [
      [{ x: 0, y: 1.33, z: 0 }, 320, -80],
      [{ x: -0.12, y: 1.45, z: 0 }, 602.467253177, -362.467253177],
      [{ x: -0.12, y: 1.45, z: 0.5 }, 696.623004236, -456.623004236],
      [{ x: -0.14, y: 1.41, z: 0.5 }, 759.393504942, -331.082002824],
      [{ x: 0.12, y: 1.27, z: -0.5 }, 94.026197458, 32.986901271]
    ]) {
      const ndc = project3D(target, view, point);
      checkPoint({ x: ndc.x * target.logicalWidth / 2, y: -ndc.y * 960 }, x, y);
    }
  }
});
