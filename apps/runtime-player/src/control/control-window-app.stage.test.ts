import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CharacterApi, CharacterSelectionStatus } from "../preload/character-bridge-contract";
import { SettingsWarnings } from "../settings/settings-warnings";
import { createCharacterSession } from "./selection/use-character-selection";

const status: CharacterSelectionStatus = {
  selectedModelId: "sky", displayedModelId: "sky", displayedKind: "3d",
  savedModelId: "sky", previewVisible: false, warningMessage: null
};

function setup(delayInitial = false) {
  const off = vi.fn();
  const onStatusChanged = vi.fn<CharacterApi["onStatusChanged"]>().mockReturnValue(off);
  const snapshot = {
    list: {
      characters: [{ characterId: "a", name: "アオイ" }],
      models: [
        { characterId: "a", modelId: "sky", name: "夏服", kind: "3d" as const },
        { characterId: "a", modelId: "spring", name: "春服", kind: "2d" as const }
      ]
    },
    status
  };
  let current = status;
  let resolveInitial!: () => void;
  const initial = new Promise<typeof snapshot>(resolve => { resolveInitial = () => resolve(snapshot); });
  const read = vi.fn(async () => ({ ...snapshot, status: current }));
  if (delayInitial) read.mockReturnValueOnce(initial);
  const session = createCharacterSession({ read, onStatusChanged, register: vi.fn(), select: vi.fn(), retry: vi.fn() });
  const dispose = session.subscribe();
  const publish = (next: CharacterSelectionStatus) => {
    current = next;
    onStatusChanged.mock.calls[0]![0](next);
  };
  const render = (page: "characters" | "motion" = "motion") => renderToStaticMarkup(createElement(SettingsWarnings, {
    selection: session.store.getState(), page, capabilities: { tracking: true, channel: false },
    openPage: vi.fn(), showStage: vi.fn(), notify: vi.fn()
  }));
  return { publish, render, dispose, off, resolveInitial, read };
}

describe("Shared Stage warnings", () => {
  it("keeps delayed 3D input ahead of an older read, clears it on recovery and ignores events after disposal", async () => {
    const { publish, render, dispose, off, resolveInitial, read } = setup(true);
    publish({ ...status, inputWarning: "3D tracking input is delayed." });
    await Promise.resolve();
    expect(read).toHaveBeenCalledTimes(2);
    resolveInitial();
    await Promise.resolve();
    expect(render()).toContain("3Dの入力が遅れています");
    expect(render("characters")).toContain("3Dの入力が遅れています");
    expect(render()).not.toContain("キャラクターで確認");
    publish(status);
    expect(render()).toBe("");
    dispose();
    expect(off).toHaveBeenCalledOnce();
    publish({ ...status, warningMessage: "Could not save framing." });
    expect(render()).toBe("");
  });

  it.each([
    ["Could not save the model selection or framing.", "未保存"],
    ["Could not import the previous Runtime Export.", "書き出しを移行"],
    ["Could not read or migrate the Stage settings.", "ステージ設定を読み込めず"],
    ["This model is displayed but could not be registered.", "共有名簿に登録"]
  ])("shows the affected model and route to recovery for %s, then removes the warning", async (warningMessage, label) => {
    const { publish, render, dispose } = setup();
    await Promise.resolve();
    publish({ ...status, warningMessage });
    expect(render()).toContain(label);
    expect(render()).toContain("アオイ / 夏服");
    expect(render()).toContain("キャラクターで確認");
    expect(render("characters")).toBe("");
    publish(status);
    expect(render()).toBe("");
    dispose();
  });

  it("distinguishes a selection failure from a save error", async () => {
    const { publish, render, dispose } = setup();
    await Promise.resolve();
    publish({ ...status, requestedModelId: "spring", errorMessage: "Model missing" });
    expect(render()).toContain("姿を切り替えられません");
    expect(render()).toContain("切替先　アオイ / 春服");
    expect(render()).toContain("表示中　アオイ / 夏服");
    expect(render()).not.toContain("未保存");
    dispose();
  });
});
