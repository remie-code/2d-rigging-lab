import { describe, expect, it } from "vitest";

import { createStageViewport } from "./stage-viewport";
import {
  applyStagePanDelta,
  applyStageWheelZoom,
  centerStageViewTransform,
  serializeStageViewTransform,
  createResetStageViewTransform
} from "./stage-view-transform";

describe("stage view transform", () => {
  it("keeps reset view equal to the exported-bounds initial fit", () => {
    const viewport = createStageViewport({
      viewportWidth: 400,
      viewportHeight: 200,
      paddingRatio: 0.1,
      modelBounds: {
        x: 10,
        y: 20,
        width: 100,
        height: 50
      },
      viewTransform: createResetStageViewTransform()
    });

    expect(viewport).toEqual({
      width: 400,
      height: 200,
      stageToViewport: {
        scale: expect.closeTo(0.9, 10),
        translate: {
          x: 146,
          y: 59.5
        }
      }
    });
  });

  it.each([
    { width: 1000, height: 720, initialFit: 0.9072 },
    { width: 480, height: 2000, initialFit: 0.8064 }
  ])("preserves the old Spout2 fit of $width x $height across wider and lower-resolution outputs", ({ width, height, initialFit }) => {
    const modelBounds = { x: -421, y: 80, width, height };
    const viewTransform = { zoomScale: 1.25, pan: { x: 320, y: -80 } };
    for (const [logicalWidth, pixelWidth, pixelHeight] of [
      [1080, 1080, 1920], [1260, 1260, 1920], [1440, 1440, 1920], [1620, 1620, 1920], [1620, 1080, 1280]
    ] as const) {
      const { stageToViewport: projection } = createStageViewport({
        viewportWidth: pixelWidth, viewportHeight: pixelHeight,
        frame: { logicalWidth, logicalHeight: 1920, pixelWidth, pixelHeight },
        modelBounds, viewTransform
      });
      const scale = pixelHeight / 1920;
      expect(projection.scale / scale).toBeCloseTo(initialFit * 1.25, 10);
      // The tilted face reaches x=1220 in the old output. 140 px were clipped.
      const x = modelBounds.x + width / 2 + 288 / initialFit;
      const y = modelBounds.y + height / 2 - 344 / initialFit;
      const projectedX = x * projection.scale + projection.translate.x;
      const projectedY = y * projection.scale + projection.translate.y;
      expect(projectedX / scale).toBeCloseTo(1220 + (logicalWidth - 1080) / 2, 9);
      expect(projectedY / scale).toBeCloseTo(450, 9);
      expect(projectedX < pixelWidth).toBe(logicalWidth >= 1440);
    }
  });

  it("applies wheel zoom around the pointer and then drag pan", () => {
    const zoomed = applyStageWheelZoom({
      transform: createResetStageViewTransform(),
      wheelDeltaY: -100,
      anchor: {
        x: 100,
        y: 50
      },
      zoomSensitivity: Math.log(2) / 100
    });
    const panned = applyStagePanDelta(zoomed, {
      x: 25,
      y: -10
    });
    const viewport = createStageViewport({
      viewportWidth: 400,
      viewportHeight: 200,
      paddingRatio: 0.1,
      modelBounds: {
        x: 10,
        y: 20,
        width: 100,
        height: 50
      },
      viewTransform: panned
    });

    expect(zoomed.zoomScale).toBeCloseTo(2);
    expect(zoomed.pan.x).toBeCloseTo(-100);
    expect(zoomed.pan.y).toBeCloseTo(-50);
    expect(panned.pan).toEqual({
      x: -75,
      y: -60
    });
    expect(viewport.stageToViewport.scale).toBeCloseTo(1.8);
    expect(viewport.stageToViewport.translate.x).toBeCloseTo(84.1875);
    expect(viewport.stageToViewport.translate.y).toBeCloseTo(12.75);
  });

  it("clamps zoom while keeping the pointer anchor stable", () => {
    const zoomed = applyStageWheelZoom({
      transform: createResetStageViewTransform(),
      wheelDeltaY: -10_000,
      anchor: {
        x: 10,
        y: 20
      },
      minZoomScale: 0.5,
      maxZoomScale: 3
    });

    expect(zoomed.zoomScale).toBe(3);
    expect(zoomed.pan).toEqual({
      x: -20,
      y: -40
    });
  });

  it("serializes reset transform with the frame-centred coordinate space", () => {
    expect(serializeStageViewTransform(createResetStageViewTransform()))
      .toEqual({
        zoomScale: 1,
        pan: {
          x: 0,
          y: 0
        },
        coordinateSpace: "stage-frame-center-v2"
      });
  });

  it("centers the model by clearing pan while preserving zoom", () => {
    expect(
      centerStageViewTransform({
        zoomScale: 2.5,
        pan: {
          x: -120,
          y: 64
        }
      })
    ).toEqual({
      zoomScale: 2.5,
      pan: {
        x: 0,
        y: 0
      }
    });
  });
});
