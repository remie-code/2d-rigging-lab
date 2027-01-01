import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StageThreeDChannel, StageThreeDMotionEvent } from "../stage/stage-channel";
import type { ThreeDAutonomousChannel } from "../stage/three-d/three-d-runtime";
import { bindAutonomousThreeD } from "./autonomous-three-d";

const key = { owner: 7, generation: 3, sectionIndex: 0 };
const mouth = { a: 0.5, i: 0.25, u: 0, e: 0, o: 0, open: 0.75 };
function fixture() {
  const driver = {
    activate: vi.fn<ThreeDAutonomousChannel["activate"]>().mockResolvedValue({
      speechIds: ["clip"], neutralIds: [], faceRoles: ["Blink"], fingers: false, sleeves: false,
      legs: false, chinRight: false, gaze: false
    }),
    sendEvent: vi.fn<ThreeDAutonomousChannel["sendEvent"]>().mockReturnValue(true),
    sendFrame: vi.fn<ThreeDAutonomousChannel["sendFrame"]>().mockReturnValue(true)
  };
  const sample = vi.fn(() => ({ mouth, neutral: null, gaze: null }));
  const release = vi.fn();
  const gestureStarted = vi.fn();
  const channel = {
    approval: { root: "stage3d-motions", speech: [{ id: "clip", sha256: "a".repeat(64) }], neutral: [] },
    bind: vi.fn<StageThreeDChannel["bind"]>().mockReturnValue({ sample, release, gestureStarted })
  };
  const context = {
    manifest: { manifestPath: "m", directoryPath: "d", modelName: "m", packageId: "p", sha256: "0".repeat(64) },
    isCurrent: vi.fn(() => true), fail: vi.fn()
  };
  return {
    driver, channel, context, sample, release, gestureStarted,
    bind: () => bindAutonomousThreeD({ autonomous: driver }, context, channel),
    emit: (event: StageThreeDMotionEvent) => channel.bind.mock.calls[0]![1](event)
  };
}

beforeEach(() => { vi.useFakeTimers({ now: 5000 }); });
afterEach(() => { vi.useRealTimers(); });

it("samples one frame per tick and forwards all events between ticks in order", async () => {
  const f = fixture();
  const unbind = await f.bind();
  expect(f.driver.activate).toHaveBeenCalledWith(f.channel.approval, expect.any(Function));
  expect(f.channel.bind.mock.calls[0]![0].speechIds).toEqual(["clip"]);
  expect(vi.getTimerCount()).toBe(1);
  const events = [
    { ...key, op: "begin" },
    { ...key, op: "play", performanceId: "look", attentionTargetId: "partner", clipId: "clip" },
    { ...key, op: "end" },
    { ...key, op: "cancel" }
  ] as const;
  for (const event of events) f.emit(event);
  expect(f.driver.sendEvent.mock.calls.map(([event]) => event)).toEqual(events);
  expect(f.driver.sendFrame).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(32);
  expect(f.sample.mock.calls).toEqual([[5000], [5016], [5032]]);
  expect(f.driver.sendFrame.mock.calls.map(([frame]) => frame)).toEqual([1, 2, 3].map(frameSeq =>
    ({ frameSeq, mouth, neutral: null, gaze: null })));
  unbind();
  unbind();
  expect(f.release).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
  f.emit({ ...key, op: "begin" });
  vi.advanceTimersByTime(1000);
  expect(f.driver.sendEvent).toHaveBeenCalledTimes(4);
  expect(f.driver.sendFrame).toHaveBeenCalledTimes(3);
});

it("forwards gesture starts only for the currently bound Unity session", async () => {
  const f = fixture();
  const release = await f.bind();
  const notify = f.driver.activate.mock.calls[0]![1]!;
  const gesture = { owner: 1, generation: 1, selectionSeq: 2, gestureId: "nod" };
  notify(gesture);
  f.context.isCurrent.mockReturnValue(false);
  notify(gesture);
  f.context.isCurrent.mockReturnValue(true);
  release();
  notify(gesture);
  expect(f.gestureStarted.mock.calls).toEqual([[gesture]]);
});

it("never publishes capabilities from a superseded activation", async () => {
  const f = fixture();
  const pending = f.bind();
  f.context.isCurrent.mockReturnValue(false);
  (await pending)();
  expect(f.channel.bind).not.toHaveBeenCalled();
  expect(f.driver.sendFrame).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it("rejects a failed first send before the selection is committed", async () => {
  const f = fixture();
  f.driver.sendFrame.mockReturnValue(false);
  await expect(f.bind()).rejects.toThrow(/autonomous 3D input/);
  expect(f.release).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it.each(["frame", "event"] as const)("stops and reports a %s failure exactly once", async kind => {
  const f = fixture();
  const unbind = await f.bind();
  if (kind === "frame") f.driver.sendFrame.mockReturnValue(false);
  else f.driver.sendEvent.mockImplementation(() => { throw new Error("private"); });
  f.emit({ ...key, op: "begin" });
  vi.advanceTimersByTime(100);
  expect(f.context.fail).toHaveBeenCalledOnce();
  expect(f.context.fail.mock.calls[0]![0].message).not.toContain("private");
  expect(vi.getTimerCount()).toBe(0);
  unbind();
  expect(f.release).toHaveBeenCalledOnce();
});
