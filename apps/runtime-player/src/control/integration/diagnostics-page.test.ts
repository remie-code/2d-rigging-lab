import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RuntimePlayerControlChannelStatus } from "../../preload/channel-bridge-contract";
import type { PlayerSurfaceProps } from "../player-ui";
import { InputDiagnosticsPanel } from "../input-diagnostics-panel";
import { subscribeDiagnostics, diagnosticJson } from "./diagnostics-data";
import { activeOverlays, BrowserDetails, ChannelDetails } from "./diagnostics-details";
import { DiagnosticsPage } from "./diagnostics-page";
import { PerformanceDiagnosticsPage } from "../performance-diagnostics-page";

const props = (kind: "2d" | "3d" | null, id = "shown", tracking = true): PlayerSurfaceProps => ({
  capabilities: { tracking, channel: !tracking },
  selection: {
    status: { selectedModelId: id, displayedModelId: id, displayedKind: kind, warningMessage: null },
    list: null, select: vi.fn(), retry: vi.fn(), refresh: vi.fn()
  },
  notify: vi.fn(), showStage: vi.fn()
});

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("diagnostic bridge lifetime", () => {
  it("discards a late initial read and notifications after disposal", async () => {
    let receive!: (value: number) => void;
    const update = vi.fn(), off = vi.fn(), failed = vi.fn();
    const dispose = subscribeDiagnostics(async () => 1, callback => {
      receive = callback;
      callback(2);
      return off;
    }, update, failed);
    await Promise.resolve();
    dispose();
    receive(3);
    expect(off).toHaveBeenCalledOnce();
    expect(update.mock.calls).toEqual([[2]]);
    expect(failed).not.toHaveBeenCalled();
  });

  it("does not reapply an older channel revision after the initial read or later notifications", async () => {
    let receive!: (value: { revision: number }) => void;
    const update = vi.fn();
    const dispose = subscribeDiagnostics(async () => ({ revision: 3 }), callback => {
      receive = callback;
      return vi.fn();
    }, update, vi.fn());
    await Promise.resolve();
    receive({ revision: 2 });
    receive({ revision: 5 });
    receive({ revision: 4 });
    expect(update.mock.calls).toEqual([[{ revision: 3 }], [{ revision: 5 }]]);
    dispose();
  });

  it("reports initial errors, retries and ignores a stale rejection", async () => {
    const update = vi.fn(), off = vi.fn(), failed = vi.fn();
    const read = async () => { throw Error("ws://fixture.invalid/?token=private"); };
    const close = subscribeDiagnostics(read, () => off, update, failed);
    await Promise.resolve();
    expect(failed.mock.calls).toEqual([[]]);
    close();
    subscribeDiagnostics(read, () => off, update, failed)();
    const retried = subscribeDiagnostics(async () => 3, () => off, update, failed);
    await Promise.resolve();
    expect(failed).toHaveBeenCalledOnce();
    expect(update).toHaveBeenCalledWith(3);
    retried();
    expect(off).toHaveBeenCalledTimes(3);
  });

  it("remounts the capture only across model and loading boundaries", () => {
    expect(DiagnosticsPage(props("2d")).key).not.toBe(DiagnosticsPage(props("3d")).key);
    expect(DiagnosticsPage(props("2d")).key).not.toBe(DiagnosticsPage(props("2d", "other")).key);
    const same = props("2d");
    expect(DiagnosticsPage(same).key).toBe(DiagnosticsPage({ ...same, notify: vi.fn() }).key);
    expect(DiagnosticsPage(same).key).not.toBe(DiagnosticsPage({
      ...same, selection: { ...same.selection!, pending: true }
    }).key);
  });

  it.each(["2d", "3d", null] as const)("keeps input inspection and copy for tracking with model %s", kind => {
    vi.stubGlobal("window", { runtimePlayer: { stageView: {}, input: {}, channel: {}, browserSource: {}, runtimeExport: {} } });
    const markup = renderToStaticMarkup(createElement(DiagnosticsPage, props(kind)));
    expect(markup).toContain("入力診断をコピー");
    expect(markup).toContain("iFacialMocap");
    if (kind !== "2d") expect(markup).toContain('aria-label="計測対象" disabled');
    const partner = renderToStaticMarkup(createElement(DiagnosticsPage, props("2d", "other", false)));
    expect(partner).not.toContain("入力診断");
    expect(partner).toContain("Channel");
  });
});

describe("diagnostic details and privacy", () => {
  const iso = "2026-01-01T00:00:00Z";
  const channel: RuntimePlayerControlChannelStatus = {
    available: true, connection: { kind: "connected", protocolVersion: 42 },
    autoOpen: true, busy: false, error: null, settingsError: null, temporaryPort: false,
    endpointUrl: "ws://fixture.invalid/channel?token=secret",
    activeOverlays: [{ slotId: "head-horizontal", value: 0.2, remainingTtlMs: 350 }],
    revision: 4, updatedAtIso: iso,
    recentEvents: [
      { kind: "accepted", slotId: "head-horizontal", value: 0, id: 24 },
      { kind: "rejected", code: "invalidSlot", id: 23 }, { kind: "connected", id: 22 },
      { kind: "disconnected", id: 21 },
      ...Array.from({ length: 20 }, (_, index) => ({
        kind: "rejected" as const, code: "error-" + (20 - index), id: 20 - index
      }))
    ]
  };
  it("shows the protocol, values and newest 20 events without the endpoint, and expires overlays", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(iso) + 150);
    const markup = renderToStaticMarkup(createElement(ChannelDetails, { status: channel }));
    expect(markup).toContain("42");
    expect(markup).toContain("head-horizontal = 0.2");
    expect(markup).toContain("200 ms");
    expect(markup).toContain("受理　head-horizontal = 0");
    expect(markup).toContain("拒否　invalidSlot");
    expect(markup).toContain("切断");
    expect(markup).toContain("error-5");
    expect(markup).not.toMatch(/error-4|secret|fixture\.invalid/);
    expect(activeOverlays(channel, Date.parse(iso) + 350)).toEqual([]);
  });
  it("redacts credential-bearing fields in raw, parsed and normalized data and in the copied JSON", () => {
    const secret = "https://fixture.invalid/?token=private";
    const diagnostics = {
      rawFrameSample: secret,
      parser: { malformedSegmentCount: 2, parseWarnings: ["token=stolen"] },
      normalizationWarnings: ["Bearer stolen"],
      parsedFrame: { blendshapeCount: 2, blendshapes: [{ name: secret, value: 1 }, { name: "jawOpen", value: 0 }] }
    };
    const text = diagnosticJson({ diagnostics, latestRawFrame: "1".repeat(32), token: "untrusted" });
    const markup = renderToStaticMarkup(createElement(InputDiagnosticsPanel, {
      status: null, diagnostics, copy: vi.fn(), copying: false
    }));
    for (const output of [text, markup]) {
      expect(output).not.toMatch(/private|fixture\.invalid|stolen|untrusted|11111111/);
      expect(output).toContain("jawOpen");
    }
    expect(JSON.parse(text).diagnostics.parser.malformedSegmentCount).toBe(2);
  });
  it("renders an incomplete browser status without leaking boot or renderer URLs", () => {
    const status = {
      state: "running", connectedClientCount: 1, browserSourceUrl: channel.endpointUrl,
      latestClientDiagnostic: { event: "window-error", source: channel.endpointUrl, message: "token=secret" },
      latestRendererDiagnostics: { message: channel.endpointUrl, renderStatus: "error", webgl2Available: "available" }
    } as Parameters<typeof BrowserDetails>[0]["status"];
    const markup = renderToStaticMarkup(createElement(BrowserDetails, { status, showFrames: true }));
    expect(markup).toContain("ウィンドウエラー");
    expect(markup).toContain("利用可能");
    expect(markup).not.toMatch(/fixture\.invalid|secret/);
  });
  it("shows the Stage model independently of the Browser process and omits the export path", () => {
    const markup = renderToStaticMarkup(createElement(PerformanceDiagnosticsPage, {
      inputStatus: null, stageState: null, nativeStageMetrics: null, browserSourceStatus: null,
      runtimeExport: {
        loaded: true, status: "loaded", directoryPath: "private-directory", operation: "manual-open",
        statusLabel: "Runtime Export loaded", loadedAtIso: iso,
        summary: {
          modelDisplayName: "冬服", packageRevision: 24, packageId: "winter", drawableCount: 5,
          meshCount: 4, maskCount: 3, parameterCount: 8, requiredCapabilities: [],
          texturePage: { pageId: "test", path: "private-image", width: 16, height: 16, pixelFormat: "rgba8", byteLength: 1024 }
        }
      },
      onCopyReport: vi.fn()
    }));
    expect(markup).toContain("冬服 r24");
    expect(markup).not.toContain("private-");
  });
});
