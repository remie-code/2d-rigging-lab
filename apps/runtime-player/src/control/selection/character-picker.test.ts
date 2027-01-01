import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { autonomousThreeDUnsupported, type CharacterApi, type CharacterList, type CharacterSelectionStatus } from "../../preload/character-bridge-contract";
import { CharacterIdentity, CharacterPicker, type CharacterSelection } from "./index";
import { characterDisplay } from "./character-display";
import { createCharacterSession } from "./use-character-selection";

const person = { characterId: "a", name: "同名" };
const list: CharacterList = {
  revision: 1,
  characters: [person, { characterId: "b", name: "同名" }],
  models: [
    { characterId: "a", modelId: "a1", name: "衣装", kind: "2d" },
    { characterId: "a", modelId: "a2", name: "衣装", kind: "2d" },
    { characterId: "a", modelId: "v1", name: "夏", kind: "3d" },
    { characterId: "a", modelId: "v2", name: "冬", kind: "3d" },
    { characterId: "b", modelId: "b1", name: "別人", kind: "3d" }
  ]
};
const status: CharacterSelectionStatus = {
  selectedModelId: "a2", displayedModelId: "a2", displayedKind: "2d", savedModelId: "a2",
  requestedModelId: "a2", warningMessage: null, supports3d: true,
  recent: [
    { characterId: "a", modelId: "a2", kind: "2d" },
    { characterId: "a", modelId: "v2", kind: "3d" },
    { characterId: "b", modelId: "b1", kind: "3d" }
  ]
};
function snapshot(change: Partial<CharacterSelectionStatus> = {}): CharacterSelection {
  return { list, status: { ...status, ...change }, select: vi.fn(), retry: vi.fn(), refresh: vi.fn() };
}
function render(selection: CharacterSelection | null, tracking = true, component = CharacterPicker) {
  return renderToStaticMarkup(createElement(component, {
    selection, capabilities: { tracking, channel: !tracking }, showStage: vi.fn(), notify: vi.fn()
  }));
}

describe("compact character selection", () => {
  it("labels duplicate people and outfits and resolves the most recent outfit separately by person and type", () => {
    const view = characterDisplay(snapshot(), true);
    expect(view.name).toBe("同名 (1)");
    expect(view.model?.label).toBe("衣装 (2)");
    expect(view.target("3d")).toBe("v2");
    const volume = characterDisplay(snapshot({ displayedModelId: "v2", displayedKind: "3d" }), true);
    expect(volume.target("2d")).toBe("a2");
    expect(view.details).toBe("");
    const markup = render(snapshot());
    expect(markup).toContain("同名 (1)");
    expect(markup).not.toContain("未保存");
    expect(markup).toContain("人物と姿を選択");
    expect(markup).toContain("aria-pressed=\"true\"");
    expect(markup).toMatch(/<button[^>]*aria-disabled="true"[^>]*aria-pressed="true"[^>]*>2D/);
    expect(markup).not.toMatch(/<button[^>]* disabled=""[^>]*aria-pressed="true"/);
  });

  it("chooses another outfit of the same person and kind if a peer removed the most recent one", () => {
    const trimmed = { ...list, models: list.models.filter(m => m.modelId !== "v2") };
    expect(characterDisplay({ ...snapshot(), list: trimmed }, true).target("3d")).toBe("v1");
    const onlyOther = { ...list, models: trimmed.models.filter(m => m.modelId !== "v1") };
    expect(characterDisplay({ ...snapshot(), list: onlyOther }, true).target("3d")).toBeUndefined();
  });

  it.each([true, false])("offers the Stage's 3D capability regardless of tracking=%s", tracking => {
    expect(render(snapshot(), tracking)).toContain("3D");
    expect(characterDisplay(snapshot(), tracking).target("3d")).toBe("v2");
    expect(characterDisplay(snapshot({ supports3d: false }), tracking).target("3d")).toBeUndefined();
  });

  it("uses the registered thumbnail on both surfaces, keeping long names and all entries accessible", () => {
    const name = "ながい名前".repeat(100);
    const thumbnail = "data:image/png;base64,iVBORw0KGgo=";
    const selection = { ...snapshot(), list: { ...list, characters: [{ ...person, name, thumbnail },
      ...Array.from({ length: 500 }, (_, i) => ({ name: "人", characterId: "id" + i }))] } };
    expect(characterDisplay(selection, true).people).toHaveLength(501);
    for (const component of [CharacterPicker, CharacterIdentity]) {
      const markup = render(selection, true, component);
      expect(markup).toContain(thumbnail);
      expect(markup).toContain(name);
    }
    expect(render(snapshot())).not.toContain("<img");
  });

  it("distinguishes empty, reading, unavailable list and unregistered display", () => {
    expect(render(null)).toContain("読み込み中");
    expect(render({ ...snapshot(), list: null })).toContain("一覧の取得失敗");
    const empty = { ...snapshot({ displayedModelId: null, displayedKind: null, requestedModelId: null }),
      list: { characters: [], models: [] } };
    expect(render(empty)).toContain("設定でモデルを追加");
    const unregistered = snapshot({ displayedModelId: null, displayedKind: "2d", requestedModelId: null });
    expect(render(unregistered)).toContain("未登録の姿");
    expect(render(unregistered)).toContain("登録失敗");
    const loading = render(snapshot({ loading: true }));
    expect(loading).toMatch(/<button[^>]*class="character-trigger"[^>]*aria-disabled="true"/);
    expect(loading).not.toMatch(/<button[^>]*class="character-trigger"[^>]* disabled=/);
  });

  it("distinguishes failed load, migration and save from the displayed outfit", () => {
    const failed = characterDisplay(snapshot({ requestedModelId: "v2", errorMessage: "missing" }), true);
    expect(failed.problem).toBe("切替が未反映");
    expect(failed.details).toContain("冬");
    expect(failed.details).toContain("衣装 (2)");
    expect(characterDisplay(snapshot({ warningMessage: "Could not read or migrate the Stage settings." }), true).problem)
      .toBe("復元失敗");
    expect(characterDisplay(snapshot({ savedModelId: "a1" }), true).problem).toBe("設定が未保存");
    expect(characterDisplay({ ...snapshot(), retryFailed: true }, true).problem).toBe("再試行失敗");
  });

  it("explains how to retry a 3D selection with an older player", () => {
    const selection = snapshot({
      displayedKind: null, displayedModelId: null, requestedModelId: "v2", errorMessage: autonomousThreeDUnsupported
    });
    const view = characterDisplay(selection, false);
    expect(view.details).toContain(autonomousThreeDUnsupported);
    expect(view.details).toContain("冬");
    expect(view.retry).toBe(selection.retry);
  });
});

function sessionFixture() {
  const api = {
    read: vi.fn<CharacterApi["read"]>().mockResolvedValue({ list, status }),
    onStatusChanged: vi.fn<CharacterApi["onStatusChanged"]>().mockReturnValue(vi.fn()),
    onListChanged: vi.fn<NonNullable<CharacterApi["onListChanged"]>>().mockReturnValue(vi.fn()),
    select: vi.fn<CharacterApi["select"]>(), register: vi.fn<CharacterApi["register"]>(), retry: vi.fn<CharacterApi["retry"]>()
  };
  const session = createCharacterSession(api);
  return { api, ...session, current: () => session.store.getState()! };
}
const tick = async () => { await Promise.resolve(); await Promise.resolve(); };

describe("per-window selection session", () => {
  it("subscribes before reading and rejects stale snapshots and callbacks after disposal", async () => {
    const { api, subscribe, current } = sessionFixture();
    const off = subscribe();
    expect(api.onListChanged).toHaveBeenCalledBefore(api.read);
    expect(api.onStatusChanged).toHaveBeenCalledBefore(api.read);
    api.onStatusChanged.mock.calls[0]![0]({ ...status, displayedModelId: null, loading: true });
    await tick();
    expect(current().status.loading).toBe(true);
    api.read.mockResolvedValueOnce({ list: { ...list, revision: 2 }, status });
    api.onListChanged.mock.calls[0]![0]();
    await tick();
    expect(current().list?.revision).toBe(2);
    await current().refresh();
    expect(current().list?.revision).toBe(2);
    const last = current();
    off();
    api.onStatusChanged.mock.calls[0]![0]({ ...status, loading: true });
    api.onListChanged.mock.calls[0]![0]();
    expect(current()).toBe(last);
    expect(api.read).toHaveBeenCalledTimes(3);
  });

  it("retries the list instead of selecting an ID removed by the other Stage", async () => {
    const { api, subscribe, current } = sessionFixture();
    const off = subscribe();
    await tick();
    api.select.mockResolvedValueOnce({ result: "error", message: "removed" });
    api.read.mockResolvedValue({ list: { ...list, revision: 2, models: list.models.filter(m => m.modelId !== "v2") }, status });
    await current().select("v2");
    const view = characterDisplay(current(), true);
    expect(view.details).toContain("別の姿を選んで");
    expect(current().failedSelection).toBeFalsy();
    await view.retry?.();
    expect(api.read).toHaveBeenCalledTimes(3);
    expect(api.select).toHaveBeenCalledOnce();
    api.select.mockResolvedValueOnce({ result: "loaded" });
    await current().select("a1");
    expect(current().removedSelection).toBe(false);
    off();
  });

  it("keeps the failed choice and retry failure across preview-only messages", async () => {
    const { api, subscribe, current } = sessionFixture();
    const off = subscribe();
    await tick();
    api.select.mockRejectedValue(new Error("retry"));
    await current().select("v1");
    const notify = api.onStatusChanged.mock.calls[0]![0];
    notify({ ...status, previewVisible: true });
    await characterDisplay(current(), true).retry?.();
    expect(api.select.mock.calls).toEqual([["v1"], ["v1"]]);
    api.retry.mockRejectedValueOnce(new Error("IPC"));
    await current().retry();
    notify({ ...status, previewVisible: false });
    expect(current().retryFailed).toBe(true);
    off();
  });

  it("keeps a newer selection when another window changes it during a delayed command", async () => {
    const { api, subscribe, current } = sessionFixture();
    const off = subscribe();
    await tick();
    let finish!: () => void;
    api.select.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ result: "error", message: "stale" });
    }));
    const pending = current().select("a1");
    const notify = api.onStatusChanged.mock.calls[0]![0];
    notify({ ...status, displayedModelId: "v2", displayedKind: "3d", requestedModelId: "v2" });
    finish();
    await pending;
    expect(current().failedSelection).toBeFalsy();
    expect(current().status.displayedModelId).toBe("v2");
    expect(api.read).toHaveBeenCalledOnce();
    off();
  });
});
