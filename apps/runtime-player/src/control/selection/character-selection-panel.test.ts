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
const sky = { characterId: "c", modelId: "sky", name: "Sky", kind: "3d" } as const;
const mixed = { ...list, models: [...list.models, sky] };
const displayed3d: CharacterSelectionStatus = {
  selectedModelId: "sky", requestedModelId: "sky", displayedModelId: "sky", displayedKind: "3d",
  savedModelId: "sky", warningMessage: null, previewVisible: true, supports3d: true
};

function selectionRows(markup: string) {
  return Object.fromEntries(Array.from(markup.matchAll(/<dt[^>]*>([^<]+)<\/dt><dd[^>]*>([^<]+)<\/dd>/g),
    ([, label, value]) => [label, value]));
}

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
  it("identifies an open but unregistered 2D export separately from the saved model", async () => {
    const { api, render, refresh } = setup();
    api.read.mockResolvedValueOnce({ list: mixed, status: {
      selectedModelId: null, displayedModelId: null, displayedKind: "2d", savedModelId: "sky",
      warningMessage: "This model is displayed but could not be registered."
    } });
    await refresh();
    expect(selectionRows(render())).toMatchObject({
      "On Stage": "Unregistered 2D export", "Last saved": "Sol / Sky · 3D"
    });
    expect(render()).toContain("could not be registered");
    expect(render()).toContain("Retry Stage Settings");
  });

  it("blocks registration, selection and retry during an externally initiated switch, then unlocks on completion", async () => {
    const { api, render, refresh, subscribeStatus, run } = setup();
    api.onStatusChanged.mockReturnValue(vi.fn());
    const dispose = subscribeStatus();
    api.read.mockResolvedValue({ list: mixed, status: displayed3d });
    await refresh();
    const notify = api.onStatusChanged.mock.calls[0]![0];
    notify({ ...displayed3d, requestedModelId: "day", displayedKind: null, displayedModelId: null, loading: true });
    expect(selectionRows(render())).toMatchObject({ Loading: "Sol / Day · 2D", "On Stage": "None" });
    expect(render()).toMatch(/<fieldset[^>]*disabled=""/);
    await run("register");
    await run("select");
    await run("retry");
    expect(api.register).not.toHaveBeenCalled();
    expect(api.select).not.toHaveBeenCalled();
    expect(api.retry).not.toHaveBeenCalled();
    notify(displayed3d);
    api.select.mockResolvedValueOnce({ result: "loaded" });
    await run("select");
    expect(api.select).toHaveBeenCalledExactlyOnceWith("sky");
    dispose();
  });

  it("registers the first 3D model via a manifest, retaining the draft on cancellation and waiting for an explicit selection", async () => {
    const { api, render, setState, getState, refresh, run } = setup();
    const empty = { ...status, selectedModelId: null, displayedModelId: null };
    api.read.mockResolvedValueOnce({ list: { characters: [], models: [] }, status: empty });
    await refresh();
    expect(render()).toContain("Model type");
    setState({ kind: "3d", characterName: " Sol ", modelName: " Sky " });
    expect(render()).toContain("3D model name");
    expect(render()).toContain("model.stage3d.json");
    expect(render()).toContain("Choose Manifest &amp; Register");
    api.register.mockResolvedValueOnce({ result: "canceled" })
      .mockResolvedValueOnce({ result: "registered", modelId: "sky" });
    await run("register");
    expect(getState()).toMatchObject({ kind: "3d", characterName: " Sol ", modelName: " Sky " });
    const only3d = { characters: [list.characters[0]!], models: [sky] };
    api.read.mockResolvedValueOnce({ list: only3d, status: empty });
    await run("register");
    expect(api.register).toHaveBeenLastCalledWith({ kind: "3d", characterName: "Sol", modelName: "Sky" });
    expect(selectionChoices(getState())).toMatchObject({ characterId: "c", modelId: "sky" });
    expect(selectionRows(render())["On Stage"]).toBe("None");
    expect(api.select).not.toHaveBeenCalled();

    api.read.mockResolvedValueOnce({ list: only3d, status: displayed3d });
    api.select.mockResolvedValueOnce({ result: "loaded" });
    await run("select");
    expect(api.select).toHaveBeenCalledExactlyOnceWith("sky");
    expect(selectionRows(render())["On Stage"]).toBe("Sol / Sky · 3D");
  });

  it("keeps a failed 3D request distinct from the saved 2D selection and restores the requested model on retry", async () => {
    const { api, render, getState, refresh, run } = setup();
    const failed: CharacterSelectionStatus = {
      ...status, requestedModelId: "sky", displayedModelId: null, displayedKind: null,
      savedModelId: "day", errorMessage: "3D runtime missing."
    };
    api.read.mockResolvedValueOnce({ list: mixed, status: failed });
    await refresh();
    expect(selectionRows(render())).toEqual({
      Requested: "Sol / Sky · 3D", "On Stage": "None", "Last saved": "Sol / Day · 2D"
    });
    expect(render()).toContain("3D runtime missing.");
    expect(render()).toContain("Retry Selection");
    expect(selectionChoices(getState()).modelId).toBe("sky");
    api.retry.mockResolvedValueOnce(displayed3d);
    api.read.mockResolvedValueOnce({ list: mixed, status: displayed3d });
    await run("retry");
    expect(api.retry).toHaveBeenCalledOnce();
    expect(api.select).not.toHaveBeenCalled();
    expect(render()).not.toContain("3D runtime missing.");
    expect(selectionRows(render())["On Stage"]).toBe("Sol / Sky · 3D");
  });

  it("allows re-selecting a re-exported 3D model and switching back to the same character's 2D model", async () => {
    const { api, render, setState, refresh, run } = setup();
    const unsaved = { ...displayed3d, savedModelId: "day", warningMessage: "Could not save." };
    api.read.mockResolvedValue({ list: mixed, status: unsaved });
    api.select.mockResolvedValue({ result: "loaded" });
    await refresh();
    expect(selectionRows(render())).toMatchObject({ "On Stage": "Sol / Sky · 3D", "Last saved": "Sol / Day · 2D" });
    expect(render()).toContain("Retry Stage Settings");
    await run("select");
    setState({ modelId: "day" });
    expect(selectionRows(render())["On Stage"]).toBe("Sol / Sky · 3D");
    api.read.mockResolvedValueOnce({
      list: mixed, status: { ...status, displayedKind: "2d", displayedModelId: "day", savedModelId: "day" }
    });
    await run("select");
    expect(api.select.mock.calls).toEqual([["sky"], ["day"]]);
    expect(selectionRows(render())["On Stage"]).toBe("Sol / Day · 2D");
    expect(render()).not.toContain("Could not save.");
  });

  it("explains the tracking requirement, blocks 3D selection and leaves 2D usable on the autonomous host", async () => {
    const { api, render, setState, refresh, run } = setup();
    api.read.mockResolvedValue({ list: mixed, status: { ...status, supports3d: false } });
    await refresh();
    setState({ modelId: "sky" });
    expect(render()).toContain("Tracking Host");
    expect(render()).toMatch(/<button[^>]*disabled=""[^>]*>.*?Show on Stage/);
    await run("select");
    expect(api.select).not.toHaveBeenCalled();
    setState({ modelId: "day" });
    api.select.mockResolvedValueOnce({ result: "loaded" });
    await run("select");
    expect(api.select).toHaveBeenCalledExactlyOnceWith("day");
  });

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
