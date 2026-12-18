import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { RuntimePlayerDynamicsTuningStatus } from "../../preload/dynamics-tuning-bridge-contract";
import type { PhysiologySectionId, PhysiologyStatus } from "../../preload/physiology-bridge-contract";
import { DynamicsEditor, PhysiologyEditor } from "./motion-tuning";
import { StageEditor } from "./motion-mapping";
import { MotionLoadFailure } from "./motion-controls";
import { MotionPage } from "./motion-page";

beforeEach(() => {
  vi.stubGlobal("window", { runtimePlayer: { physiology: {}, dynamicsTuning: {}, stageView: {} } });
});
afterEach(() => vi.unstubAllGlobals());
const model = { modelDisplayName: "モデル", packageId: "fixture", packageRevision: 1, loadedAtIso: "today" };
const ready = {
  runtimeExport: model, status: "ready", statusLabel: "", updatedAtIso: "", profileStatus: {
    kind: "saved", label: "", warningMessages: []
  }
} as const;

it("exposes no 2D or partner controls for a displayed 3D model", () => {
  const html = renderToStaticMarkup(createElement(MotionPage, {
    capabilities: { tracking: true, channel: false }, notify: vi.fn(), showStage: vi.fn(),
    selection: { list: null, select: vi.fn(), retry: vi.fn(), refresh: vi.fn(), status: { selectedModelId: "3d", displayedKind: "3d", warningMessage: null } }
  }));
  expect(html).toContain("3Dの動き");
  expect(html).not.toMatch(/揺れもの|ふだんの仕草|表情|保存済み/);
});

it("keeps tuning values and warning details and offers recovery after a failed save", () => {
  const values = { outputScale: 1.2, damping: 80, limit: 0, lengthScale: 1, gravityScale: .5, enabled: true };
  const status: RuntimePlayerDynamicsTuningStatus = {
    ...ready, profileStatus: { kind: "save-failed", label: "", warningMessages: ["書き込み失敗"] },
    groups: [{ groupId: "bangs", displayName: "前髪", inputSummary: [{ parameterId: "body", kind: "in" }],
      outputSummary: [{ parameterId: "hair", kind: "out" }], exportedValues: values, effectiveValues: values,
      override: { damping: 80 }, hasOverride: true, warningMessages: ["部位警告"] }],
    tuningRevision: 2, dynamicsGroupCount: 1, overriddenGroupCount: 1, dynamicsSignatureHash: null, effectiveProfile: null
  };
  const render = (snapshot: RuntimePlayerDynamicsTuningStatus) => renderToStaticMarkup(createElement(DynamicsEditor,
    { status: snapshot, read: vi.fn() }));
  const html = render(status);
  for (const text of ["前髪", "body", "hair", "部位警告", "書き込み失敗", "再試行", 'max="80"', "初期値に戻す"]) {
    expect(html).toContain(text);
  }
  expect(html.match(/type="range"/g)).toHaveLength(5);
  expect(html).not.toContain("保存済み");
  const disabled = render({ ...status, groups: status.groups.map(group => ({
    ...group, effectiveValues: { ...group.effectiveValues, enabled: false }
  })) });
  expect(disabled.match(/<input[^>]*disabled/g)).toHaveLength(5);
  expect(render({ ...status, profileStatus: { kind: "stale", label: "", warningMessages: [] } }))
    .toContain("以前の設定をすべて復元できませんでした");
  expect(render({ ...status, groups: [] })).toContain("調整できる揺れものがありません");
});

it.each([
  ["blink", 4, "規則的"], ["gaze", 3, "短く"], ["head", 2, "強く"], ["posture", 2, "多め"],
  ["stagePresence", 1, "姿勢に合わせて"], ["speech", 1, "くっきり"]
] as const)("offers only the selected %s controls, with verbal ends", (section: PhysiologySectionId, count, label) => {
  const status: PhysiologyStatus = { ...ready, available: true, revision: 1, overriddenSectionCount: 0,
    sections: [{ section, tones: {}, hasOverride: false }] };
  const html = renderToStaticMarkup(createElement(PhysiologyEditor,
    { status, read: vi.fn(), speech: section === "speech" }));
  expect(html.match(/type="range"/g)).toHaveLength(count);
  expect(html).toContain(label);
  expect(html).not.toMatch(/<output|受信|トラッキング/);
});

it("protects unreadable profiles and directs the user to reload the model", () => {
  const html = renderToStaticMarkup(createElement(MotionLoadFailure, { target: "仕草と口の動き" }));
  expect(html).toContain("仕草と口の動きの保存設定を読み込めません");
  expect(html).toContain("キャラクターを開く");
  expect(html).not.toMatch(/初期化|初期値|保存済み|type="range"/);
});

it.each([true, false])("distinguishes Stage load and save errors, retrying either (readFailed=%s)", readFailed => {
  const html = renderToStaticMarkup(createElement(StageEditor, {
    part: "scale", picker: null, profile: null, calibrate: vi.fn(), read: vi.fn(),
    status: {
      stageMotion: { settings: {
        enabled: true, horizontal: { limitPx: 100, strengthPx: 10, invert: false },
        scale: { limit: .14, strength: .07, invert: false }, deadZone: .1, reaction: 5
      } },
      persistence: { status: "save-failed", readFailed, statusLabel: "", updatedAtIso: "",
        storageLabel: "window-state/runtime-player.json", warningMessages: ["private path"] }
    }
  }));
  expect(html).toContain(readFailed ? "読込失敗" : "未保存");
  expect(html).toContain("再試行");
  expect(html).not.toContain("private path");
  expect(html).toContain('value="7"');
  expect(html).toContain('value="14"');
});
