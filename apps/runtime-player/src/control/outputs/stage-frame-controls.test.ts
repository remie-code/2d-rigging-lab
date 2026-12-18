import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { defaultStageFrame } from "../../shared/stage-frame";
import { PlayerButton } from "../control-window-components";
import { frameForOutput, StageFrameControls } from "./stage-frame-controls";

const stopped = { enabled: false, state: "stopped", error: null, settingsError: null } as const;
const status = {
  revision: 1, senderName: "test", frame: defaultStageFrame, frameError: null,
  spout2: stopped, browser: stopped
};
const wide = { ...defaultStageFrame, logicalWidth: 1620, pixelHeight: 1280 };

function controls(overrides: Partial<Parameters<typeof StageFrameControls>[0]> = {}) {
  const callbacks = { onEdit: vi.fn(), onApply: vi.fn(), onReload: vi.fn() };
  const nodes = StageFrameControls({ ...callbacks, status, draft: null, busy: false, failed: false, ...overrides });
  const selects: ((event: { target: { value: string } }) => void)[] = [];
  const buttons = new Map<string, { disabled: boolean; onClick: () => void }>();
  function visit(children: ReactNode) {
    Children.forEach(children, (node) => {
      if (!isValidElement<{ children?: ReactNode; label: string; disabled: boolean;
        onClick: () => void; onChange: typeof selects[number] }>(node)) return;
      if (node.type === "select") selects.push(node.props.onChange);
      else if (node.type === PlayerButton) buttons.set(String(node.props.children), node.props);
      else visit(node.props.children);
    });
  }
  visit(nodes);
  return { ...callbacks, markup: renderToStaticMarkup(nodes), selects, buttons };
}

describe("Stage frame controls", () => {
  it("edits logical width and output height independently and requires explicit apply", () => {
    const initial = controls();
    expect(initial.buttons.get("配信枠を適用")?.disabled).toBe(true);
    initial.selects[0]!({ target: { value: "1620" } });
    const full = { ...wide, pixelWidth: 1620, pixelHeight: 1920 };
    expect(initial.onEdit).toHaveBeenCalledWith(full);
    const wider = controls({ draft: full });
    wider.selects[1]!({ target: { value: "1280" } });
    expect(wider.onEdit).toHaveBeenCalledWith(wide);
    const pending = controls({ draft: wide });
    for (const label of ["左右の余白", "270", "出力解像度", "未適用",
      "現在の出力 1080 × 1920 px"]) expect(pending.markup).toContain(label);
    const actionRow = pending.markup.split('class="frame-apply"')[1];
    expect(actionRow).toMatch(/role="status">未適用.*元に戻す.*配信枠を適用/);
    expect(initial.markup).not.toContain("未適用");
    expect(pending.onApply).not.toHaveBeenCalled();
    expect(pending.buttons.get("配信枠を適用")?.disabled).toBe(false);
    pending.buttons.get("配信枠を適用")!.onClick();
    expect(pending.onApply).toHaveBeenCalledOnce();
    pending.buttons.get("元に戻す")!.onClick();
    expect(pending.onEdit).toHaveBeenCalledWith(null);
  });

  it("preserves non-preset frames and refuses fractional widths or over-budget outputs", () => {
    const custom = { ...status, frame: { ...defaultStageFrame, logicalWidth: 1081, pixelWidth: 1081 } };
    const h = controls({ status: custom });
    expect(h.markup).toContain("片側 0.5 px");
    expect(h.markup).toContain("選択不可");
    h.selects[1]!({ target: { value: "1280" } });
    expect(h.onEdit).not.toHaveBeenCalled();
    expect(frameForOutput(1920, 2881)).toBeNull();
    expect(frameForOutput(3840, 960)).toMatchObject({ pixelWidth: 1920, pixelHeight: 960 });
  });

  it("locks edits during restore or update and reloads settings independently of Apply", () => {
    for (const h of [controls({ status: { ...status, spout2: { ...stopped, state: "restoring" } } }),
      controls({ busy: true, draft: wide })]) {
      expect(h.markup).toMatch(/<fieldset[^>]* disabled/);
      expect(h.buttons.get("処理中…")?.disabled ?? h.buttons.get("復元中…")?.disabled).toBe(true);
    }
    const h = controls({ status: { ...status, frameError: "frame.json error" }, failed: true });
    expect(h.markup).toContain("frame.json error");
    expect(h.markup).toContain("確認できませんでした");
    h.buttons.get("配信枠を再読込")!.onClick();
    expect(h.onReload).toHaveBeenCalledOnce();
    expect(h.onApply).not.toHaveBeenCalled();
  });
});
