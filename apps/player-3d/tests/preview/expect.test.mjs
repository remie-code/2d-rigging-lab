import test from "node:test";
import assert from "node:assert/strict";
import { expectedView, assertView } from "./expect.mjs";

const frame = { logicalWidth: 1080, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1920 };
const view = { coordinateSpace: "stage-frame-center-v2", zoomScale: 2, pan: { x: 10, y: -20 } };
const drag = { action: "Drag", visible: true, clientWidth: 540, clientHeight: 800,
  x: 270, y: 400, deltaX: 48, deltaY: 24, notches: 0 };
const wheel = { ...drag, action: "Wheel", x: 286, y: 388, deltaX: 0, deltaY: 0, notches: 1 };

test("height-limited drag uses logical pixels and positive-down, independent of zoom and resolution", () => {
  const expected = { ...view, pan: { x: 125.2, y: 37.6 } };
  assertView(expectedView(view, frame, drag), expected);
  assertView(expectedView(view, { ...frame, pixelWidth: 540, pixelHeight: 960 }, drag), expected);
  assert.deepEqual(view.pan, { x: 10, y: -20 });
});
test("width-limited drag with odd client dimensions uses the full logical width", () => {
  const wide = { ...frame, logicalWidth: 1620, pixelWidth: 1080, pixelHeight: 1280 };
  const result = expectedView(view, wide, { ...drag, clientWidth: 405, clientHeight: 801, deltaX: -8 });
  assertView(result, { ...view, pan: { x: -22, y: 76 } });
});
test("scaled client sizes and offsets preserve the same logical gesture", () => {
  for (const factor of [1.25, 1.5, 1.75]) {
    for (const event of [drag, wheel]) {
      const scaled = { ...event };
      for (const key of ["clientWidth", "clientHeight", "x", "y", "deltaX", "deltaY"])
        scaled[key] *= factor;
      if (scaled.x % 1) {
        // Half a pixel on an odd-width viewport must be accounted for, not silently rounded.
        scaled.x = Math.floor(scaled.x);
        scaled.y = Math.floor(scaled.y);
      }
      const expected = expectedView(view, frame, event);
      if (event === wheel) {
        const correction = (1 - 1.1) * 1920 / scaled.clientHeight;
        expected.pan.x += (scaled.x - event.x * factor) * correction;
        expected.pan.y += (scaled.y - event.y * factor) * correction;
      }
      assertView(expectedView(view, frame, scaled), expected);
    }
  }
});
test("wheel keeps the off-center point fixed, round trips, and clamps", () => {
  const zoomed = expectedView(view, frame, wheel);
  assertView(zoomed, { ...view, zoomScale: 2.2, pan: { x: 7.16, y: -19.12 } });
  assertView(expectedView(zoomed, frame, { ...wheel, notches: -1 }), view);
  for (const [zoomScale, notches] of [[0.1, -1], [12, 1]]) {
    const edge = { ...view, zoomScale };
    assertView(expectedView(edge, frame, { ...wheel, notches }), edge);
  }
});
test("hidden or outside gestures and incorrect returned views fail", () => {
  assertView(expectedView(view, frame, { ...drag, action: "Inspect", visible: false }), view);
  assert.throws(() => expectedView(view, frame, { ...drag, visible: false }));
  assert.throws(() => expectedView(view, frame, { ...drag, x: 2 }));
  assert.throws(() => expectedView(view, frame, { ...wheel, action: "Unsupported" }));
  assert.throws(() => assertView({ ...view, pan: { x: 11, y: -20 } }, view));
  assert.throws(() => assertView({ ...view, zoomScale: NaN }, view));
  assert.throws(() => assertView({ ...view, coordinateSpace: "other" }, view));
});
