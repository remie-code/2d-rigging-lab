export interface StageFrame {
  readonly logicalWidth: number;
  readonly logicalHeight: 1920;
  readonly pixelWidth: number;
  readonly pixelHeight: number;
}

export const defaultStageFrame: StageFrame = Object.freeze({
  logicalWidth: 1080,
  logicalHeight: 1920,
  pixelWidth: 1080,
  pixelHeight: 1920
});

export function parseStageFrame(value: unknown): StageFrame | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { logicalWidth, logicalHeight, pixelWidth, pixelHeight } = value as Partial<StageFrame>;
  if (typeof logicalWidth !== "number" || !Number.isInteger(logicalWidth) ||
      logicalWidth < defaultStageFrame.logicalWidth || logicalWidth > 3840 ||
      logicalHeight !== defaultStageFrame.logicalHeight ||
      !isPixelDimension(pixelWidth) || !isPixelDimension(pixelHeight) ||
      pixelWidth * pixelHeight > 8_294_400 ||
      pixelWidth * logicalHeight !== pixelHeight * logicalWidth) return null;
  return { logicalWidth, logicalHeight, pixelWidth, pixelHeight };
}

function isPixelDimension(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 4096;
}

/** Centre the logical frame in any preview or output, retaining fractional edges. */
export function containStageFrame(frame: StageFrame, width: number, height: number) {
  const fitWidth = width * frame.logicalHeight <= height * frame.logicalWidth;
  const scale = fitWidth ? width / frame.logicalWidth : height / frame.logicalHeight;
  const clipWidth = fitWidth ? width : height * frame.logicalWidth / frame.logicalHeight;
  const clipHeight = fitWidth ? width * frame.logicalHeight / frame.logicalWidth : height;
  return {
    scale,
    x: (width - clipWidth) / 2,
    y: (height - clipHeight) / 2,
    width: clipWidth,
    height: clipHeight
  };
}

// The old 2D Spout2 transform scaled its upper-left origin along with the
// model. Account for that displacement at migration and on each motion sample.
export function compensateStagePanForLegacyZoom(
  pan: { readonly x: number; readonly y: number },
  zoomDelta: number
) {
  return {
    x: pan.x + zoomDelta * (defaultStageFrame.logicalWidth / 2),
    y: pan.y + zoomDelta * (defaultStageFrame.logicalHeight / 2)
  };
}
