import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CharacterApi, CharacterSelectionStatus } from "../../preload/character-bridge-contract";
import type { RuntimeExportStatus } from "../../preload/runtime-export-bridge-contract";
import type { RuntimePlayerVariantControllerApi, RuntimePlayerVariantControlGroup } from "../../preload/runtime-variant-bridge-contract";
import { createRuntimeVariantControllerStatus } from "../../shared/runtime-export-variant-selection";
import { characterDisplay } from "./character-display";
import { characterChange, registerOutfit, targetMissing } from "./character-editor";
import { CharacterPage, type CharacterSelection } from "./index";
import { ExportDetails, followStatus, variantAction, VariantControls } from "./model-actions";

const list = {
  revision: 6,
  characters: [
    { name: "空", characterId: "c", thumbnail: "data:image/png;base64,iVBORw0KGgo=" },
    { name: "空", characterId: "d" }
  ],
  models: [
    { characterId: "c", name: "夏", modelId: "first", kind: "2d" },
    { characterId: "c", name: "夏", modelId: "second", kind: "3d" },
    { characterId: "d", name: "別人の衣装", modelId: "other", kind: "2d" }
  ]
} as const;

function snapshot(status: Partial<CharacterSelectionStatus> = {}): CharacterSelection {
  return { list, status: { selectedModelId: "first", displayedModelId: "first", displayedKind: "2d",
    savedModelId: "first", warningMessage: null, ...status }, select: vi.fn(), retry: vi.fn(), refresh: vi.fn() };
}
function render(selection: CharacterSelection | null, tracking = true) {
  return renderToStaticMarkup(createElement(CharacterPage, {
    selection, capabilities: { tracking, channel: !tracking }, showStage: vi.fn(), notify: vi.fn()
  }));
}
const person = characterDisplay(snapshot(), true, true).people[0]!;
const target = { mode: "menu", revision: 6, person } as const;
const outfit = { ...target, model: person.outfits[1]! };

describe("Settings character management", () => {
  it("expands only the displayed person, distinguishes duplicates and exposes direct 2D Open even in 3D", () => {
    const markup = render(snapshot({ displayedKind: "3d", displayedModelId: "second", savedModelId: "second" }));
    for (const label of ["空 (1)", "空 (2)", "夏 (1)に切り替える", "夏 (2)", "使用中", "2Dを開く",
      "一覧を更新", "モデル情報・差分", "モデルを追加", "キャラクターを追加", list.characters[0].thumbnail]) {
      expect(markup).toContain(label);
    }
    expect(markup).not.toContain("別人の衣装");
    expect(markup).not.toContain("未保存");
  });

  it("enables 3D selection on a capable partner and preserves registration on older Stages", () => {
    const markup = render(snapshot(), false);
    expect(markup).toContain("このステージでは再生できません");
    expect(markup).toContain("夏 (2)のその他の操作");
    expect(markup).not.toContain("夏 (2)に切り替える");
    expect(render(snapshot())).toContain("夏 (2)に切り替える");
    expect(render(snapshot({ supports3d: true }), false)).toContain("夏 (2)に切り替える");
    expect(render(snapshot({ supports3d: false }))).not.toContain("夏 (2)に切り替える");
  });

  it("separates pending, empty, failed reads, failed selections and unsaved state", () => {
    expect(render(null)).toContain("読み込み中");
    expect(render({ ...snapshot(), list: null })).toContain("一覧の取得失敗");
    expect(render({ ...snapshot({ displayedModelId: null, displayedKind: null }),
      list: { models: [], characters: [] } })).toContain("人物を登録");
    expect(render(snapshot({ loading: true }))).toMatch(/<button[^>]*disabled=""[^>]*aria-label="夏 \(2\)に切り替える"/);
    const failed = render(snapshot({ requestedModelId: "second", errorMessage: "missing" }));
    expect(failed).toContain("再試行");
    expect(failed).toContain("要求 空 (1) / 夏 (2)");
    expect(failed).toContain("保存 空 (1) / 夏 (1)");
    expect(render(snapshot({ savedModelId: "other" }))).toContain("設定が未保存");
    expect(render(snapshot({ displayedModelId: null }))).toContain("登録失敗");
  });

  it("keeps the last entry in a large list accessible by its full name", () => {
    const long = "長い名前".repeat(120);
    const characters = Array.from({ length: 300 }, (_, i) => ({ characterId: String(i), name: i === 299 ? long : String(i) }));
    const markup = render({ ...snapshot(), list: { ...list, characters: [...list.characters, ...characters] } });
    expect(markup).toContain(long + "のその他の操作");
  });

  it("uses the original profile save reason in both windows when a manual Open is declined", () => {
    const selection = snapshot({ requestedModelId: null,
      errorMessage: "表示中のモデルの設定を保存できません。保存先を確認して再試行してください。" });
    const compact = characterDisplay(selection, true);
    expect(compact.retry).toBe(selection.retry);
    for (const message of [compact.details, render(selection)]) {
      expect(message).toContain("表示中のモデルの設定を保存できません");
      expect(message).not.toContain("登録内容と参照先");
    }
  });

  it("requires a refresh when another Stage removes the person during registration", () => {
    const registering = { ...target, mode: "register" as const };
    expect(targetMissing(registering, snapshot())).toBe(false);
    expect(targetMissing(registering, { ...snapshot(), list: { ...list, characters: [list.characters[1]] } })).toBe(true);
    expect(targetMissing(outfit, { ...snapshot(), list: { ...list, models: [] } })).toBe(true);
  });

  it("uses registered IDs and edit revisions for renames, thumbnails and relocation", () => {
    expect(characterChange({ mode: "add", revision: 0 }, "add", " Sol ")).toEqual({ action: "addCharacter", name: "Sol" });
    expect(characterChange(target, "rename", " New ")).toEqual({
      action: "renameCharacter", name: "New", characterId: "c", expectedRevision: 6
    });
    expect(characterChange(outfit, "rename", " Moon ")).toEqual({
      action: "renameModel", name: "Moon", modelId: "second", expectedRevision: 6
    });
    for (const mode of ["image", "clear"] as const) {
      expect(characterChange(target, mode, "")).toEqual({
        action: mode === "clear" ? "clearThumbnail" : "chooseThumbnail", characterId: "c", expectedRevision: 6
      });
    }
    expect(characterChange(outfit, "relocate", "")).toEqual({ action: "relocate", modelId: "second", expectedRevision: 6 });
  });

  it("only includes the explicit stop ID for a matching model or its owner", () => {
    expect(characterChange(target, "remove", "", "first")).toEqual({
      action: "removeCharacter", characterId: "c", expectedRevision: 6, stopModelId: "first"
    });
    expect(characterChange(outfit, "remove", "", "second")).toEqual({
      action: "removeModel", modelId: "second", expectedRevision: 6, stopModelId: "second"
    });
    expect(characterChange(outfit, "remove", "", "first")).not.toHaveProperty("stopModelId");
    expect(characterChange(target, "remove", "", "other")).not.toHaveProperty("stopModelId");
  });

  it.each(["2d", "3d"] as const)("reuses the %s draft after rejection or cancellation without starting playback", async kind => {
    const register = vi.fn<CharacterApi["register"]>().mockResolvedValueOnce({ result: "error", message: "invalid" })
      .mockResolvedValueOnce({ result: "canceled" }).mockResolvedValueOnce({ result: "registered", modelId: "new" });
    const api = { register, select: vi.fn() } as unknown as CharacterApi;
    const run = () => registerOutfit(api, person, " New ", kind);
    expect(await run()).toMatchObject({ result: "error", message: "invalid" });
    expect(await run()).toEqual({ result: "canceled" });
    expect(await run()).toEqual({ result: "registered", modelId: "new" });
    for (const [request] of register.mock.calls) expect(request).toEqual({ characterId: "c", modelName: "New", kind });
    expect(api.select).not.toHaveBeenCalled();
  });

  it("guides users to rename an existing ID, including a concurrent registration", async () => {
    const api = { register: vi.fn().mockResolvedValueOnce({ result: "registered", modelId: "first" })
      .mockResolvedValueOnce({ result: "registered", modelId: "new", existingName: "冬" }) } as unknown as CharacterApi;
    for (const name of ["夏 (1)", "冬"]) {
      const result = await registerOutfit(api, person, "Duplicate", "2d");
      expect(result).toMatchObject({ result: "error", reload: true, message: expect.stringContaining(name) });
      expect(result).toMatchObject({ message: expect.stringContaining("名前を変更") });
    }
  });
});

const option = { variantId: "var_b", displayName: "眼鏡", active: true } as const;
const single: RuntimePlayerVariantControlGroup = {
  mode: "singleSelect", displayName: "表情", variantGroupId: "vgrp_face", variants: [option]
};
const multi = { ...single, mode: "multiToggle", variantGroupId: "vgrp_accessory" } as const;
const status = createRuntimeVariantControllerStatus({ model: null, nowIso: "now" });

describe("model information and variants", () => {
  it("presents complete export paths, model statistics and artifact errors", () => {
    const directoryPath = "/fixture/" + "folder/".repeat(50);
    const renderDetails = (value: unknown) => renderToStaticMarkup(createElement(ExportDetails, { status: value as RuntimeExportStatus }));
    const loaded = renderDetails({ status: "loaded", directoryPath,
      summary: { drawableCount: 14, meshCount: 12, modelDisplayName: "Sky" } });
    expect(loaded).toContain(directoryPath);
    expect(loaded).toContain("描画要素 14　メッシュ 12");
    const failed = renderDetails({ status: "error", directoryPath, error: {
      code: "runtimeExport.invalidModel", message: "invalid", artifactPath: "model.json", details: ["detail"]
    } });
    for (const label of [directoryPath, "invalid", "model.json", "detail"]) expect(failed).toContain(label);
  });

  it.each([["no-model", "2Dモデルを開く"], ["legacy-export", "旧形式"], ["no-variants", "差分はありません"]] as const)(
    "explains %s and disables reset", (state, reason) => {
      const markup = renderToStaticMarkup(createElement(VariantControls, { status: { ...status, state },
        disabled: false, change: vi.fn() }));
      expect(markup).toContain(reason);
      expect(markup).toContain('disabled=""');
    });

  it("sends the displayed generation for single, multiple, and reset commands", async () => {
    const api = { selectSingle: vi.fn(), toggleMulti: vi.fn(), resetToDefault: vi.fn() } as unknown as RuntimePlayerVariantControllerApi;
    await variantAction(api, 7, single, option);
    await variantAction(api, 7, multi, option);
    await variantAction(api, 7);
    expect(api.selectSingle).toHaveBeenCalledWith({ generation: 7, variantGroupId: "vgrp_face", variantId: "var_b" });
    expect(api.toggleMulti).toHaveBeenCalledWith({ generation: 7, variantGroupId: "vgrp_accessory", variantId: "var_b", active: false });
    expect(api.resetToDefault).toHaveBeenCalledWith({ generation: 7 });
    const markup = renderToStaticMarkup(createElement(VariantControls, {
      status: { ...status, generation: 7, state: "ready", controlsEnabled: true, groups: [single, multi] },
      disabled: true, change: vi.fn()
    }));
    expect(markup).toContain("単一選択");
    expect(markup).toContain("複数選択");
    expect(markup).toMatch(/<fieldset disabled=""/);
  });

  it("keeps each failed read independent of the other stream, ignoring late reads and disposed listeners", async () => {
    const stream = () => {
      let emit!: (value: string) => void;
      const apply = vi.fn();
      const off = followStatus<string>({ getStatus: async () => { throw new Error("read"); },
        onStatusChanged(fn) { emit = fn; return vi.fn(); } }, apply);
      return { emit, apply, off };
    };
    const model = stream(), variants = stream();
    variants.emit("current");
    await Promise.resolve();
    expect(model.apply).toHaveBeenCalledWith(null);
    expect(variants.apply.mock.calls).toEqual([["current"]]);
    variants.emit("latest");
    expect(model.apply.mock.calls).toEqual([[null]]);
    model.off();
    model.emit("late");
    expect(model.apply).toHaveBeenCalledOnce();
    variants.off();
  });
});
