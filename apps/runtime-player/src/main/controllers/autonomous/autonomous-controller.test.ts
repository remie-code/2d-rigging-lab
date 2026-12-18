import { expect, it, vi } from "vitest";
import { createAutonomousController, type AutonomousDrive } from "./autonomous-controller";

it("delivers effective activations and Stage posture without a model or parameter mapping", () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(1000);
    const base = { "body-x": 0.25, "eye-blink-left": 0.5 };
    const overlay = vi.fn(() => ({ "body-x": -0.75, "mouth-open": 0.8 }));
    const sample = vi.fn(() => base);
    const controller = createAutonomousController({
      frameIntervalMs: 20,
      createGenerator: () => ({ behaviorIds: [], sample }),
      getChannelOverlay: overlay
    });
    const drives: AutonomousDrive[] = [];
    controller.start({ seed: 42, publishDrive: drive => drives.push(drive) });
    vi.advanceTimersByTime(40);
    expect(controller.getLatestStageMotionSignal().horizontal).toBe(-0.75);
    controller.stop();
    expect(sample).toHaveBeenNthCalledWith(1, 20);
    expect(drives[0]).toEqual({
      timestampMs: 1020,
      sequence: 1,
      activations: { "body-x": -0.75, "eye-blink-left": 0.5, "mouth-open": 0.8 }
    });
    expect(overlay).toHaveBeenNthCalledWith(2, 1040, base, drives[0]?.activations);
    expect(controller.getLatestStageMotionSignal().horizontal).toBeNull();
    expect(base["body-x"]).toBe(0.25);
  } finally {
    vi.useRealTimers();
  }
});
