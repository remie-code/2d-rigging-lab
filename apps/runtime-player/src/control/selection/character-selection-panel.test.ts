import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { CharacterApi, CharacterSelectionStatus } from "../../preload/character-bridge-contract";
import { SelectionControls } from "./character-selection-panel";
import { createCharacterSelectionStore, selectionChoices } from "./character-selection-store";

const status = { selectedModelId: "day", warningMessage: null };
const list = {
  characters: [{ characterId: "c", name: "Sol" }, { characterId: "d", name: "Luna" }],
  models: [
    { characterId: "c", modelId: "day", name: "Day" },
    { characterId: "c", modelId: "eve", name: "Evening" },
    { characterId: "d", modelId: "night", name: "Night" }
  ]
};

function setup() {
  const api = {
    read: vi.fn<CharacterApi["read"]>().mockResolvedValue({ list, status }),
    register: vi.fn<CharacterApi["register"]>(),
    select: vi.fn<CharacterApi["select"]>(),
    retry: vi.fn<CharacterApi["retry"]>(),
    onStatusChanged: vi.fn<CharacterApi["onStatusChanged"]>()
  };
  const controller = createCharacterSelectionStore(api);
  const { getState, setState } = controller.store;
  const render = () => renderToStaticMarkup(createElement(SelectionControls, {
    controller, state: getState(), loading: false
  }));
  return { api, render, getState, setState, ...controller };
}

describe("Character selection", () => {
  it("keeps the Stage label distinct from the candidate and limits models to the chosen character", async () => {
    const { render, setState, refresh } = setup();
    await refresh();
    expect(render()).toContain("Sol / Day");
    expect(render()).toContain("Evening");
    expect(render()).not.toContain("Night");
    expect(render()).toContain("Refresh Shared List");
    setState({ characterId: "d" });
    expect(render()).toContain("Sol / Day");
    expect(render()).not.toContain("Evening");
    expect(render()).toContain("Night");
    expect(render()).toContain("Show on Stage");
  });

  it("starts empty, adds a character and model, and follows the registry's returned IDs without switching Stage", async () => {
    const { api, render, getState, setState, refresh, run } = setup();
    api.read.mockResolvedValueOnce({ list: { characters: [], models: [] }, status: { ...status, selectedModelId: null } });
    await refresh();
    expect(render()).toContain("Character name");
    expect(render()).toContain("2D model name");
    setState({ characterName: " Luna ", modelName: " Night " });
    api.register.mockResolvedValue({ result: "registered", modelId: "night" });
    await run("register");
    expect(api.register).toHaveBeenCalledWith({ characterName: "Luna", modelName: "Night" });
    expect(selectionChoices(getState())).toMatchObject({ characterId: "d", modelId: "night" });
    expect(api.select).not.toHaveBeenCalled();
    expect(render()).toContain("Sol / Day");
  });

  it("keeps the draft across registration errors and cancellation before retrying", async () => {
    const { api, render, setState, refresh, run } = setup();
    await refresh();
    setState({ characterId: "c", modelId: "", modelName: "Evening" });
    api.register.mockResolvedValueOnce({ result: "error", message: "Invalid export" })
      .mockResolvedValueOnce({ result: "canceled" })
      .mockResolvedValueOnce({ result: "registered", modelId: "eve" });
    await run("register");
    expect(render()).toContain("Invalid export");
    expect(render()).toContain("Retry Registration");
    await run("register");
    expect(render()).toContain('value="Evening"');
    expect(render()).not.toContain("Invalid export");
    await run("register");
    expect(api.register).toHaveBeenLastCalledWith({ characterId: "c", modelName: "Evening" });
    expect(render()).toContain("Show on Stage");
  });

  it("retries the same ID and ignores superseded results, following the actual Stage on success", async () => {
    const { api, render, setState, refresh, run } = setup();
    await refresh();
    setState({ characterId: "d" });
    api.select.mockResolvedValueOnce({ result: "error", message: "Missing" })
      .mockResolvedValueOnce({ result: "superseded" })
      .mockResolvedValueOnce({ result: "loaded" });
    await run("select");
    expect(render()).toContain("Retry Selection");
    expect(render()).toContain("Missing");
    await run("select");
    expect(render()).not.toContain("Missing");
    expect(render()).toContain("Sol / Day");
    api.read.mockResolvedValueOnce({ list, status: { ...status, selectedModelId: "night" } });
    await run("select");
    expect(api.select.mock.calls).toEqual([["night"], ["night"], ["night"]]);
    expect(render()).toContain("Luna / Night");
  });

  it("recovers the shared list and Stage settings independently", async () => {
    const { api, render, refresh, run } = setup();
    api.read.mockResolvedValueOnce({ list: null, status: { ...status, warningMessage: "Check the slot" } });
    await refresh();
    expect(render()).toContain("Retry Shared List");
    expect(render()).toContain("Retry Stage Settings");
    expect(render()).toContain("Check the slot");
    api.retry.mockResolvedValue(status);
    await run("retry");
    expect(api.retry).toHaveBeenCalledOnce();
    expect(render()).not.toContain("Retry");
    expect(render()).toContain("Sol / Day");
  });

  it("keeps the newest list and a live save warning when earlier requests finish late", async () => {
    const { api, render, refresh, subscribeStatus } = setup();
    await refresh();
    const release = vi.fn();
    api.onStatusChanged.mockReturnValue(release);
    const unsubscribe = subscribeStatus();
    const read = api.read;
    let resolve!: (value: { list: null; status: CharacterSelectionStatus }) => void;
    read.mockReturnValueOnce(new Promise(done => { resolve = done; }));
    const stale = refresh();
    const latest = refresh();
    api.onStatusChanged.mock.calls[0]![0]({ ...status, warningMessage: "Could not save framing" });
    await latest;
    resolve({ list: null, status });
    await stale;
    expect(render()).toContain("Sol / Day");
    expect(render()).toContain("Could not save framing");
    expect(render()).not.toContain("Retry Shared List");
    unsubscribe();
    expect(release).toHaveBeenCalledOnce();
  });

  it("refreshes a newly registered external Open after the runtime status arrived", async () => {
    const { api, refresh, subscribeStatus, render } = setup();
    const updated = { ...status, selectedModelId: "new" };
    api.onStatusChanged.mockReturnValue(() => undefined);
    subscribeStatus();
    await refresh();
    api.read.mockResolvedValueOnce({
      list: { ...list, models: [...list.models, { characterId: "c", modelId: "new", name: "Sunrise" }] },
      status: updated
    });
    api.onStatusChanged.mock.calls[0]![0](updated);
    await vi.waitFor(() => expect(render()).toContain("Sol / Sunrise"));
  });
});
