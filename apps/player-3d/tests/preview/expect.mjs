import assert from "node:assert/strict";

function validateView(view) {
  assert.equal(view.coordinateSpace, "stage-frame-center-v2");
  assert(Number.isFinite(view.zoomScale) && view.zoomScale > 0);
  assert(Number.isFinite(view.pan.x) && Number.isFinite(view.pan.y));
}

// Client coordinates and stage pan both increase to the right and down.
export function expectedView(view, frame, event) {
  validateView(view);
  const { logicalWidth, logicalHeight } = frame;
  const { action, clientWidth, clientHeight, x, y, deltaX, deltaY, notches } = event;
  assert.equal(logicalHeight, 1920);
  assert(Number.isInteger(logicalWidth) && logicalWidth >= 1080 && logicalWidth <= 3840);
  assert(Number.isInteger(clientWidth) && clientWidth > 0 && Number.isInteger(clientHeight) && clientHeight > 0);
  const result = { ...view, pan: { ...view.pan } };
  if (action === "Inspect") return result;
  assert.equal(event.visible, true);
  assert([x, y, deltaX, deltaY, notches].every(Number.isInteger));
  const scale = Math.max(logicalWidth / clientWidth, logicalHeight / clientHeight);
  const ax = (x - clientWidth / 2) * scale;
  const ay = (y - clientHeight / 2) * scale;
  assert(ax >= -logicalWidth / 2 && ax < logicalWidth / 2 &&
    ay >= -logicalHeight / 2 && ay < logicalHeight / 2, "Start outside the preview frame");
  if (action === "Drag") {
    assert.equal(notches, 0);
    result.pan.x += deltaX * scale;
    result.pan.y += deltaY * scale;
  } else {
    assert.equal(action, "Wheel");
    assert(deltaX === 0 && deltaY === 0 && notches !== 0);
    result.zoomScale = Math.min(12, Math.max(0.1, view.zoomScale * 1.1 ** notches));
    const ratio = result.zoomScale / view.zoomScale;
    result.pan.x = ax + (view.pan.x - ax) * ratio;
    result.pan.y = ay + (view.pan.y - ay) * ratio;
  }
  return result;
}

export function assertView(actual, expected) {
  validateView(actual);
  validateView(expected);
  // Unity uses single-precision floats for mouse positions and view transforms.
  for (const [key, a, b, epsilon] of [
    ["zoomScale", actual.zoomScale, expected.zoomScale, 1e-5],
    ["pan.x", actual.pan.x, expected.pan.x, 0.005],
    ["pan.y", actual.pan.y, expected.pan.y, 0.005],
  ]) assert(Math.abs(a - b) <= epsilon, `${key}: expected ${b}, got ${a}`);
}
