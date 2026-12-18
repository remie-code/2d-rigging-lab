import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayerSurfaceProps } from "../player-ui";
import type { RuntimePlayerOutputApi, RuntimePlayerOutputStatus } from "../../preload/output-bridge-contract";
import { browserFallbackPortLabel } from "../../preload/output-bridge-contract";
import { defaultStageFrame } from "../../shared/stage-frame";
import { FramingPage } from "./framing-page";
import { OutputsPage, copyValue, sendOutputOperation } from "./outputs-page";

// Render the actual pages with synchronous samples. Subscription ordering and
// renderer lifetimes are covered separately in main-strips and diagnostics-data.
vi.mock("./revision-status", () => ({
  useRevisionStatus: (api: { getStatus: () => unknown }) => ({ value: api.getStatus(), pending: false })
}));
vi.mock("./diagnostics-data", () => ({
  useDiagnosticSource: (_enabled: boolean, read: () => unknown) => ({ value: read(), failed: false })
}));

const token = "private-access-token";
const running = { enabled: true, state: "running", error: null, settingsError: null } as const;
const output: RuntimePlayerOutputStatus = {
  revision: 1, browser: running, spout2: running, frame: defaultStageFrame,
  frameError: null, senderName: "preserved-stage-sender"
};

function page(kind: "2d" | "3d" | null, partner = false): PlayerSurfaceProps {
  return {
    capabilities: { channel: partner, tracking: !partner },
    selection: {
      status: { displayedModelId: kind && "model", displayedKind: kind, previewVisible: false, selectedModelId: "model", warningMessage: null },
      list: { characters: [{ characterId: "c", name: "name" }],
        models: [{ characterId: "c", modelId: "model", name: "model" }] },
      retry: vi.fn(), refresh: vi.fn(), select: vi.fn()
    },
    notify: vi.fn(),
    showStage: vi.fn()
  };
}

function sample() {
  const stage = {
    stageWindow: { windowState: "created", bounds: { x: 4, y: 5, width: 540, height: 960 } },
    stageView: { transform: { pan: { x: 12, y: -16 }, zoomScale: 1.5 }, renderStatus: { status: "ready" } },
    capture: { arrangeModeEnabled: false, clickThroughEnabled: true, alwaysOnTopEnabled: true, windowTitle: "Stage — partner" },
    persistence: { storageLabel: "window-state/runtime-player.json", warningMessages: [] as string[], status: "saved", updatedAtIso: "now" }
  };
  const channel = {
    available: true, connection: { kind: "open" }, endpointUrl: "ws://localhost/channel?token=" + token,
    autoOpen: true, busy: false, temporaryPort: true, settingsError: null as string | null
  };
  const browser = {
    state: "running", statusLabel: browserFallbackPortLabel, browserSourceUrl: "http://localhost/stage?token=" + token
  };
  const outputs = { ...output };
  vi.stubGlobal("window", { runtimePlayer: {
    channel: { getStatus: () => channel }, outputs: { getStatus: () => outputs },
    stageView: { getState: () => stage }, stagePngCapture: {},
    runtimeExport: { getStatus: () => ({ status: "loaded" }) },
    browserSource: { getStatus: () => browser }
  } });
  return { stage, channel, outputs, browser };
}

beforeEach(() => { sample(); });
afterEach(() => vi.unstubAllGlobals());

describe("構図・配信枠", () => {
  it("separates manual framing, shared frame and 2D-only window controls", () => {
    const html = renderToStaticMarkup(createElement(FramingPage, page("2d")));
    for (const label of ["このモデルのみ", "初期位置に戻す", "中央に戻す", "X 12", "Y -16", "150%",
      "ステージ共通", "左右の余白", "出力解像度", "配信枠を適用", "元に戻す", "配置モード",
      "クリック透過", "常に最前面", "Stage — partner", "タイトルをコピー", "PNGを撮影", "保存先を開く",
      "window-state/runtime-player.json", "540 × 960"]) expect(html).toContain(label);
    expect(html).not.toContain("<canvas");
  });

  it("can reopen a hidden 3D preview but offers no 2D window settings", () => {
    const html = renderToStaticMarkup(createElement(FramingPage, page("3d")));
    expect(html).toContain("3Dプレビューを表示");
    expect(html).toContain("初期位置に戻す");
    expect(html).not.toContain("PNGを撮影");
    expect(html).not.toContain("クリック透過");
  });

  it("still offers framing and PNG for a displayed 2D export after registration failed", () => {
    const props = page("2d");
    Object.assign(props.selection!.status, { displayedModelId: null, warningMessage: "Export could not be registered" });
    const html = renderToStaticMarkup(createElement(FramingPage, props));
    for (const label of ["中央に戻す", "初期位置に戻す", "PNGを撮影"]) {
      const button = html.split("<button").find(part => part.split("</button>")[0]?.includes(label));
      expect(button).toBeTruthy();
      expect(button?.split(">")[0]).not.toContain("disabled");
    }
    expect(html).toContain("登録失敗");
    expect(html).toContain("未反映");
    expect(html).not.toContain("未保存");
  });

  it.each([["Could not read Stage settings", "読込失敗"], ["Could not save selection", "未保存"]])(
    "distinguishes selection failures (%s)", (warningMessage, label) => {
      const props = page("2d");
      Object.assign(props.selection!.status, { warningMessage });
      const html = renderToStaticMarkup(createElement(FramingPage, props));
      expect(html).toContain(label);
      expect(html).toContain("再試行");
      expect(html).not.toContain("保存済み");
    });

  it("offers a read retry without a saved label on an unreadable window file", () => {
    const { stage } = sample();
    Object.assign(stage.persistence, { status: "save-failed", readFailed: true, warningMessages: ["read failure"] });
    const html = renderToStaticMarkup(createElement(FramingPage, page("2d")));
    expect(html).toContain("読込失敗");
    expect(html).toContain("再試行");
    expect(html).not.toContain("保存済み");
  });

  it("never claims a save when the framing or window store failed", () => {
    const { stage } = sample();
    stage.persistence.status = "save-failed";
    stage.persistence.warningMessages.push("window save failed");
    const html = renderToStaticMarkup(createElement(FramingPage, page(null)));
    expect(html).toContain("ウィンドウ設定を保存できません");
    expect(html).toContain("再試行");
    expect(html).toContain("未保存");
    expect(html).not.toContain("保存済み");
    expect(html).toContain("撮影には2Dモデルが必要です");
  });
});

describe("外部連携", () => {
  it("shows pending persistence when reopening with an already running output", () => {
    const { outputs } = sample();
    outputs.spout2 = { ...running, saving: true };
    const html = renderToStaticMarkup(createElement(OutputsPage, page("2d")));
    expect(html).toContain("保存中");
    expect(html).not.toContain("保存済み");
  });

  it("keeps both temporary URLs hidden, shows OBS sizes and offers separate manual and launch operations", () => {
    const html = renderToStaticMarkup(createElement(OutputsPage, page("2d", true)));
    for (const label of ["待受を停止", "接続待ち", "起動時に待受を開始", "一時ポート",
      "Channel URLを表示", "Channel URLをコピー", "ソースURLを表示", "ソースURLをコピー",
      "送信名をコピー", output.senderName, "1080 × 1920"]) expect(html).toContain(label);
    expect(html).not.toContain(token);
  });

  it("explains 3D transparency and omits partner controls for tracking", () => {
    const html = renderToStaticMarkup(createElement(OutputsPage, page("3d")));
    expect(html).toContain("透過中");
    expect(html).toContain("Spout2");
    expect(html).not.toContain("Cockpit");
  });

  it("separates a failed route, an unsaved setting and the retry actions", () => {
    const { outputs, channel } = sample();
    outputs.spout2 = { ...running, state: "error", error: "sender busy" };
    channel.settingsError = "save failed";
    const html = renderToStaticMarkup(createElement(OutputsPage, page("2d", true)));
    expect(html).toContain("Spout2を再試行");
    expect(html).toContain("sender busy");
    expect(html).toContain("保存を再試行");
    expect(html).not.toContain("保存済み");
  });

  it.each([false, true])("resends the desired value %s on IPC failure and distinguishes a route retry", async enabled => {
    const api = { setEnabled: vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue(output),
      retry: vi.fn().mockResolvedValue(output) } as unknown as RuntimePlayerOutputApi;
    await expect(sendOutputOperation(api, "browser", enabled)).rejects.toThrow();
    await sendOutputOperation(api, "browser", enabled);
    expect(api.setEnabled).toHaveBeenNthCalledWith(2, "browser", enabled);
    expect(api.retry).not.toHaveBeenCalled();
    await sendOutputOperation(api, "browser", "retry");
    expect(api.retry).toHaveBeenCalledWith("browser");
  });

  it("copies the explicit value only to the clipboard on success and never to a notification", async () => {
    const writeText = vi.fn().mockRejectedValueOnce(new Error(token)).mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const notify = vi.fn();
    await copyValue(token, "ソースURL", notify);
    await copyValue(token, "ソースURL", notify);
    expect(writeText).toHaveBeenCalledWith(token);
    expect(notify.mock.calls.map(call => call[1])).toEqual(["error", "success"]);
    expect(JSON.stringify(notify.mock.calls)).not.toContain(token);
  });
});
