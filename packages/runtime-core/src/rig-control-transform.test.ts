import { describe, expect, it } from "vitest";

import { normalizeTransformNumber } from "./rig-control-transform.js";

const expectLegacyRounding = (value: number): void => {
  const expected = Math.abs(value) < 1e-12 ? 0 : Number(value.toFixed(12));
  expect(normalizeTransformNumber(value), String(value)).toBe(expected);
};

describe("normalizeTransformNumber", () => {
  it("preserves the zero threshold, signed inputs, and non-finite values", () => {
    for (const value of [0, Number.MIN_VALUE, 1e-12 * (1 - Number.EPSILON), 1e-12, Infinity, NaN]) {
      expectLegacyRounding(value);
      expectLegacyRounding(-value);
    }
  });

  it("distinguishes true decimal ties from products rounded onto a tie", () => {
    // The first two products become 1.5 and 2.5, from opposite sides.
    for (const value of [1.5e-12, 2.5e-12, 1.0000000000005, 1234.0000000000005, 1 / 8192, 3 / 8192]) {
      expectLegacyRounding(value);
      expectLegacyRounding(-value);
    }
  });

  it("matches decimal rounding across changes in double spacing", () => {
    for (const center of [2 ** 52 / 1e12, 7000 + 1 / 8192, 7000 + 3 / 8192, 8192, 1e21, Number.MAX_VALUE]) {
      for (const step of [-1, 0, 1]) {
        const value = center * (1 + step * Number.EPSILON);
        expectLegacyRounding(value);
        expectLegacyRounding(-value);
      }
    }
  });
});
