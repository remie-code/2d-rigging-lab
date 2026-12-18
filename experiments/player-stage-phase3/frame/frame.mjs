// CPU-only Wave 0 proof. Points in the frame are relative to its centre, +Y down.
const baseWidth = 1080;
const height = 1920;
const v2 = "stage-frame-center-v2";

export function readFrame(frame = {
  logicalWidth: baseWidth, logicalHeight: height, pixelWidth: baseWidth, pixelHeight: height
}) {
  const { logicalWidth, logicalHeight, pixelWidth, pixelHeight } = frame ?? {};
  if (!Number.isInteger(logicalWidth) || logicalWidth < baseWidth || logicalWidth > 3840 ||
      logicalHeight !== height ||
      ![pixelWidth, pixelHeight].every(n => Number.isInteger(n) && n >= 1 && n <= 4096) ||
      pixelWidth * pixelHeight > 8_294_400 || pixelWidth * height !== pixelHeight * logicalWidth) {
    throw new RangeError("Invalid Stage frame");
  }
  return { logicalWidth, logicalHeight, pixelWidth, pixelHeight };
}

export function readView(view) {
  const { coordinateSpace, zoomScale, pan } = view ?? {};
  const legacy = coordinateSpace === "stage-viewport-px-v1";
  if ((!legacy && coordinateSpace !== v2) || !Number.isFinite(zoomScale) || zoomScale <= 0 ||
      !Number.isFinite(pan?.x) || !Number.isFinite(pan?.y)) {
    throw new RangeError("Invalid Stage view");
  }
  if (!legacy) return view;
  // v1 applied zoom about the upper left of the original Spout2 surface.
  return readView({
    coordinateSpace: v2, zoomScale,
    pan: {
      x: pan.x + (zoomScale - 1) * baseWidth / 2,
      y: pan.y + (zoomScale - 1) * height / 2
    }
  });
}

export function project2D(bounds, view, point) {
  // Match stage-viewport.ts with the original fixed model bounds and 8% padding.
  const fit = Math.min(
    baseWidth * 0.84 / Math.max(1, bounds.width),
    height * 0.84 / Math.max(1, bounds.height)
  );
  return {
    x: (point.x - bounds.x - bounds.width / 2) * fit * view.zoomScale + view.pan.x,
    y: (point.y - bounds.y - bounds.height / 2) * fit * view.zoomScale + view.pan.y
  };
}

export function project3D(frame, view, point) {
  // LiveStage front camera, yaw 180 degrees. Translate in clip space before dividing by w.
  const w = 2 - point.z;
  if (!(w > 0)) throw new RangeError("Expected a point in front of the camera");
  const focal = 1 / Math.tan(28.6 * Math.PI / 360);
  const clipX = -point.x * focal / (frame.logicalWidth / height);
  const clipY = (point.y - 1.33) * focal;
  return {
    x: (view.zoomScale * clipX + 2 * view.pan.x * w / frame.logicalWidth) / w,
    y: (view.zoomScale * clipY - 2 * view.pan.y * w / height) / w
  };
}

export function contain(frame, width = frame.pixelWidth, surfaceHeight = frame.pixelHeight) {
  if (![width, surfaceHeight].every(n => Number.isFinite(n) && n > 0)) {
    throw new RangeError("Invalid surface dimensions");
  }
  const fitWidth = width / frame.logicalWidth <= surfaceHeight / height;
  const scale = fitWidth ? width / frame.logicalWidth : surfaceHeight / height;
  const clipWidth = fitWidth ? width : frame.logicalWidth * scale;
  const clipHeight = fitWidth ? height * scale : surfaceHeight;
  const clip = {
    x: (width - clipWidth) / 2, y: (surfaceHeight - clipHeight) / 2,
    width: clipWidth, height: clipHeight
  };
  function toLogical({ x, y }) {
    if (x < clip.x || x > clip.x + clip.width || y < clip.y || y > clip.y + clip.height) {
      return null;
    }
    // At fractional clip edges, rounding must not push the inverse outside the frame.
    const half = frame.logicalWidth / 2;
    return {
      x: Math.max(-half, Math.min(half, (x - width / 2) / scale)),
      y: Math.max(-height / 2, Math.min(height / 2, (y - surfaceHeight / 2) / scale))
    };
  }
  return {
    scale, clip, toLogical,
    toSurface({ x, y }) {
      if (Math.abs(x) > frame.logicalWidth / 2 || Math.abs(y) > height / 2) return null;
      return {
        x: clip.x + (0.5 + x / frame.logicalWidth) * clip.width,
        y: clip.y + (0.5 + y / height) * clip.height
      };
    },
    drag(view, delta) {
      return readView({
        ...view, pan: { x: view.pan.x + delta.x / scale, y: view.pan.y + delta.y / scale }
      });
    },
    zoomAt(view, anchor, nextZoomScale) {
      const point = toLogical(anchor);
      if (!point) return view;
      const zoomScale = Math.min(12, Math.max(0.1, nextZoomScale));
      const ratio = zoomScale / view.zoomScale;
      return readView({
        ...view, zoomScale,
        pan: {
          x: point.x - (point.x - view.pan.x) * ratio,
          y: point.y - (point.y - view.pan.y) * ratio
        }
      });
    }
  };
}
