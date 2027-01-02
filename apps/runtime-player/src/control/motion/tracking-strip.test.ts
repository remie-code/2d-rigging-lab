import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { RuntimePlayerInputConnectionState } from "../../preload/input-bridge-contract";
import type { RuntimePlayerThreeDCalibrationStatus } from "../../preload/input-profile-bridge-contract";
import type { PlayerSurfaceProps } from "../player-ui";
import { TrackingStrip, watchStatus } from "./tracking-strip";
import { connectionView, frontView, type TrackingSnapshot } from "./tracking-status";

const selection = (kind: "2d" | "3d") => ({
  list: null, status: { selectedModelId: "a", displayedModelId: "a", displayedKind: kind, warningMessage: null },
  select: vi.fn(), retry: vi.fn(), refresh: vi.fn()
});
const two = selection("2d");
const three = selection("3d");
const ready: RuntimePlayerThreeDCalibrationStatus = {
  phase: "ready", tracking: "tracked", generation: 1, revision: 2, profileId: "saved",
  canLookForward: true, valid: true, message: ""
};
function sample(connectionState: RuntimePlayerInputConnectionState = "receiving") {
  return {
    input: {
      source: "ifacialmocap", sourceLabel: "iFacialMocap", transport: "udp", transportLabel: "UDP",
      receivePort: 52791, localIpCandidates: [], packetCount: 42, estimatedFps: 59.9, connectionState,
      diagnostics: { trackingFrame: {
        source: "ifacialmocap", transport: "udp", timestampMs: 45, blendshapes: {},
        head: { rotationEulerDeg: { x: 1, y: 2, z: 3 } }
      } }
    },
    profile: {
      source: "ifacialmocap", transport: "udp", profileMode: "temporary-defaults", activeProfile: null, profiles: [],
      storage: { state: "missing", warningMessages: [] }, temporaryDefaultsActive: true, sessionNeutral: null, calibration: null
    },
    preferences: {
      revision: 2, saveState: "saved",
      preferences: { motionMirror: true, trackedStance: true, autoReceive: true, receivePort: 52792, iphoneHost: "" }
    }
  } satisfies TrackingSnapshot;
}
function threeSample(patch: Partial<RuntimePlayerThreeDCalibrationStatus> = {}) {
  const state = sample();
  return { ...state, profile: { ...state.profile, threeDCalibration: { ...ready, ...patch } } };
}

describe("tracking strip", () => {
  it("keeps stop available during a hand session even if the face receiver failed", () => {
    for (const input of [null, sample("idle").input, sample("error").input]) {
      expect(connectionView({ ...sample(), input }, true)).toMatchObject({ action: "stop", button: "停止" });
    }
  });

  it("does not access any input API on the partner surface", () => {
    const props: PlayerSurfaceProps = {
      capabilities: { tracking: false, channel: true }, selection: null, notify: vi.fn(), showStage: vi.fn()
    };
    expect(renderToStaticMarkup(createElement(TrackingStrip, props))).toBe("");
  });

  it.each([
    ["idle", "停止中", "開始"], ["listening", "受信待ち", "停止"],
    ["receiving", "受信中", "停止"], ["stale", "受信途絶", "停止"], ["error", "受信失敗", "再試行"]
  ] as const)("distinguishes %s despite automatic start and a retained sample", (state, label, button) => {
    const snapshot = sample(state);
    const view = connectionView(snapshot);
    expect(view).toMatchObject({ label, button });
    expect(view.detail).toEqual(state === "receiving" ? "60 fps" : undefined);
    expect(frontView(snapshot, two).disabled).toBe(state !== "receiving");
  });

  it("shows the next configured port while idle, the actual port while bound and a separate handshake failure", () => {
    expect(frontView(sample("idle"), two).second).toContain("52792");
    const { input, ...rest } = sample("listening");
    expect(frontView({ ...rest, input }, two).second).toContain("52791");
    expect(connectionView({ ...rest, input: { ...input, diagnostics: { handshake: { attempted: true, result: "error" } } } }))
      .toMatchObject({ label: "受信待ち", action: "stop", detail: "要求失敗" });
    expect(connectionView({ ...sample("idle"), preferences: { ...rest.preferences, saveState: "read-error" } }).action)
      .toBe("refresh");
    expect(connectionView({ ...rest, input: null }).action).toBe("refresh");
  });

  it("requires a fresh tracked 2D pose and distinguishes session-only alignment", () => {
    const { input, ...rest } = sample();
    const frame = input.diagnostics.trackingFrame;
    expect(frontView(sample(), two)).toMatchObject({ disabled: false, second: "2D・今回のみ" });
    for (const trackingFrame of [
      { ...frame, blendshapes: { trackingStatus: 0 } }, { ...frame, head: {} },
      { ...frame, debug: { malformedSegmentCount: 1 } }
    ]) {
      expect(frontView({ ...rest, input: { ...input, diagnostics: { trackingFrame } } }, two).disabled).toBe(true);
    }
    expect(frontView(sample(), { ...two, pending: true }).disabled).toBe(true);
    expect(frontView(sample(), three).disabled).toBe(true);
    expect(frontView(threeSample(), two).disabled).toBe(true);
    expect(frontView(sample(), null).disabled).toBe(true);
  });

  it("distinguishes 3D destinations, preserving previous values on failure", () => {
    expect(frontView(threeSample(), three).second).toContain("プロファイルに保存");
    expect(frontView(threeSample({ profileId: null }), three).second).toContain("今回のみ");
    expect(frontView(threeSample({ phase: "failed" }), three)).toMatchObject({
      disabled: false, warning: true, second: expect.stringContaining("前の正面を維持")
    });
    for (const phase of ["loading", "calibrating", "read-failed"] as const) {
      expect(frontView(threeSample({ phase }), three).disabled).toBe(true);
    }
    for (const tracking of ["offline", "untracked"] as const) {
      expect(frontView(threeSample({ tracking }), three).disabled).toBe(true);
    }
  });

  it("subscribes before reads and discards stale results, failures and notifications after cleanup", async () => {
    let emit!: (n: number) => void;
    let finish!: (n: number) => void;
    const unsubscribe = vi.fn();
    const getStatus = vi.fn(() => new Promise<number>(resolve => { finish = resolve; }));
    const apply = vi.fn();
    const watch = watchStatus({
      getStatus, onStatusChanged: listener => { emit = listener; return unsubscribe; }
    }, apply, n => n);
    emit(4);
    finish(1);
    await Promise.resolve();
    emit(3);
    expect(apply.mock.calls).toEqual([[4]]);
    getStatus.mockRejectedValueOnce(new Error("offline"));
    const retry = watch.read();
    emit(5);
    await retry;
    const disposed = watch.read();
    watch.dispose();
    emit(7);
    finish(6);
    await disposed;
    expect(apply.mock.calls).toEqual([[4], [5]]);
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
});
