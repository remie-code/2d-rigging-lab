import { describe, expect, it } from "vitest";

import { containStageFrame, defaultStageFrame, parseStageFrame } from "./stage-frame";

const wide = { logicalWidth: 1620, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1280 } as const;

describe("Stage frame dimensions", () => {
  it("keeps the old output as the default and accepts exact ratios up to the limits", () => {
    expect(defaultStageFrame).toEqual({
      logicalWidth: 1080, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1920
    });
    for (const frame of [
      defaultStageFrame, wide,
      { ...wide, logicalWidth: 1081, pixelWidth: 1081, pixelHeight: 1920 },
      { ...wide, logicalWidth: 3840, pixelWidth: 2, pixelHeight: 1 },
      { ...wide, logicalWidth: 3840, pixelWidth: 4072, pixelHeight: 2036 },
      { ...wide, logicalWidth: 1080, pixelWidth: 2160, pixelHeight: 3840 }
    ]) {
      expect(parseStageFrame({ ...frame, privateData: true })).toStrictEqual(frame);
    }
  });

  it("rejects incomplete, out-of-range, non-integral and independently rounded dimensions", () => {
    for (const value of [
      undefined, null, [], {}, { logicalWidth: 1620, logicalHeight: 1920 },
      { ...wide, logicalWidth: "1620" }, { ...wide, logicalWidth: 1079, pixelWidth: 1079, pixelHeight: 1920 },
      { ...wide, logicalWidth: 3841, pixelWidth: 3841, pixelHeight: 1920 },
      { ...wide, logicalHeight: 1280, pixelWidth: 1620 },
      { ...wide, logicalWidth: 1621 }, { ...wide, logicalWidth: 1621.5, pixelWidth: 1081 },
      { ...wide, pixelWidth: 0, pixelHeight: 0 }, { ...wide, pixelWidth: -1080, pixelHeight: -1280 },
      { ...wide, pixelWidth: NaN }, { ...wide, pixelHeight: Infinity },
      { ...wide, pixelWidth: 40.5, pixelHeight: 48 }, { ...wide, pixelHeight: 1280.001 },
      { ...wide, logicalWidth: 3840, pixelWidth: 4074, pixelHeight: 2037 }
    ]) expect(parseStageFrame(value)).toBeNull();
  });

  it("retains fractional edges and fits the same frame on either axis independently of output pixels", () => {
    for (const frame of [wide, { ...wide, pixelWidth: 1620, pixelHeight: 1920 }]) {
      expect(containStageFrame(frame, 1920, 1080)).toEqual({
        x: 504.375, y: 0, width: 911.25, height: 1080, scale: 0.5625
      });
      expect(containStageFrame(frame, 405, 800)).toEqual({
        x: 0, y: 160, width: 405, height: 480, scale: 0.25
      });
    }
  });
});
