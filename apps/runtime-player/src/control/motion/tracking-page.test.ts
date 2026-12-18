import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { RuntimePlayerThreeDCalibrationStatus } from "../../preload/input-profile-bridge-contract";
import { threeDNote } from "./tracking-calibration";
import { parseEndpoint } from "./tracking-dialog";
import { TrackingPage } from "./tracking-page";

describe("tracking settings", () => {
  it("does not access a tracking bridge on the partner surface", () => {
    expect(renderToStaticMarkup(createElement(TrackingPage, {
      capabilities: { tracking: false, channel: true }, selection: null, notify: vi.fn(), showStage: vi.fn()
    }))).toBe("");
  });

  it("validates both endpoint fields without allowing blank or exponent ports", () => {
    for (const port of ["", "0", "-1", "1e3", "51025.5", "65536", "0x10"]) expect(parseEndpoint(port, "")).toBeNull();
    for (const host of ["bad host", "a".repeat(256)]) expect(parseEndpoint("51025", host)).toBeNull();
    expect(parseEndpoint("65535", " 192.0.2.2 ")).toEqual({ receivePort: 65535, iphoneHost: "192.0.2.2" });
    expect(parseEndpoint("1", " ")).toEqual({ receivePort: 1, iphoneHost: "" });
  });

  it("explains 3D calibration storage and never implies a damaged reference can be replaced", () => {
    const ready: RuntimePlayerThreeDCalibrationStatus = {
      generation: 1, phase: "ready", profileId: "one", valid: true,
      revision: 1, tracking: "tracked", canLookForward: true, message: ""
    };
    expect(threeDNote(ready)).toContain("調整済み ・ プロファイルに保存");
    expect(threeDNote({ ...ready, profileId: null })).toContain("今回のみ");
    expect(threeDNote({ ...ready, phase: "uncalibrated", valid: false })).toContain("未調整");
    expect(threeDNote({ ...ready, phase: "loading" })).toContain("確認中");
    expect(threeDNote({ ...ready, phase: "calibrating" })).toContain("静止");
    const damaged = threeDNote({ ...ready, phase: "read-failed" });
    expect(damaged).toContain("一時既定");
    expect(damaged).not.toContain("保存");
    for (const valid of [true, false]) {
      const message = threeDNote({ ...ready, phase: "failed", valid });
      expect(message).toContain("再試行");
      expect(message.includes("前の正面を維持")).toBe(valid);
    }
  });
});
