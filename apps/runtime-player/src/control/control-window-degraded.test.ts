import { describe, expect, it, vi } from "vitest";
import { readSurface } from "./player-root";
import type { RuntimePlayerWindowContext } from "../preload/runtime-player-bridge-contract";

const tracking = { surface: "control", capabilities: { tracking: true, channel: false } } as const;
const autonomous = { surface: "control", capabilities: { tracking: false, channel: true } } as const;

describe("Input capability discovery", () => {
  it.each([tracking, autonomous])("recovers the live role after the user retries a failed lookup", async context => {
    const read = vi.fn<() => Promise<RuntimePlayerWindowContext>>()
      .mockRejectedValueOnce(new Error("Unavailable"))
      .mockResolvedValueOnce(context);
    const ready = vi.fn(), failed = vi.fn();
    const dispose = readSurface("control", read, ready, failed);
    await Promise.resolve();
    expect(failed).toHaveBeenCalledOnce();
    expect(ready).not.toHaveBeenCalled();
    dispose();
    readSurface("control", read, ready, failed);
    await Promise.resolve();
    expect(ready.mock.calls).toEqual([[context]]);
  });

  it.each([
    { ...tracking, surface: "settings" },
    { ...tracking, capabilities: { tracking: false, channel: false } },
    { ...tracking, capabilities: { tracking: true, channel: true } }
  ] as const)("withholds role-specific actions when the lookup is inconsistent", async context => {
    const ready = vi.fn(), failed = vi.fn();
    readSurface("control", async () => context, ready, failed);
    await Promise.resolve();
    expect(failed).toHaveBeenCalledOnce();
    expect(ready).not.toHaveBeenCalled();
  });

  it.each([true, false])("ignores a late role response after cleanup, success=%s", async success => {
    const ready = vi.fn(), failed = vi.fn();
    const dispose = readSurface("control", async () => {
      if (!success) throw new Error("Old request failed");
      return tracking;
    }, ready, failed);
    dispose();
    readSurface("control", async () => autonomous, ready, failed);
    await Promise.resolve();
    expect(ready.mock.calls).toEqual([[autonomous]]);
    expect(failed).not.toHaveBeenCalled();
  });
});
