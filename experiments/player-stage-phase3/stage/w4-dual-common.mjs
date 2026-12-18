import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { until } from "./w3-player.mjs";

export const button = (page, name) => page.getByRole("button", { name, exact: true });
export const state = control => control.evaluate(() => window.runtimePlayer.characters.read());
export const getView = control => control.evaluate(() => window.runtimePlayer.stageView.getViewTransform());

export async function register(session, kind, owner) {
  const { app, control, record, dir, role, model2d, manifest } = session;
  assert(["2d", "3d"].includes(kind));
  const path = kind === "3d" ? manifest : model2d;
  assert.equal(realpathSync(path), path);
  assert(path.startsWith(join(realpathSync(dir), "/")));
  const field = name => control.getByRole(name.endsWith("name") ? "textbox" : "combobox", { name, exact: true });
  if (owner) {
    await field("Character").selectOption(owner);
    await field("Model").selectOption("");
  } else await field("Character name").fill(role === "autonomousHost" ? "Chappy" : "Remie");
  await field("Model type").selectOption(kind);
  await field(kind.toUpperCase() + " model name").fill("Studio " + kind.toUpperCase());
  const previous = new Set((await state(control)).list.models.map(item => item.modelId));
  // Substitute only the native file picker. Keep selection and validation on the real Control path.
  await app.evaluate(({ dialog }, { path, property }) => {
    const original = dialog.showOpenDialog;
    dialog.showOpenDialog = async (_window, options) => {
      dialog.showOpenDialog = original;
      if (!options.properties.includes(property)) throw new Error("Unexpected registration picker");
      return { canceled: false, filePaths: [path] };
    };
  }, { path, property: kind === "3d" ? "openFile" : "openDirectory" });
  await button(control, kind === "3d" ? "Choose Manifest & Register" : "Choose Export & Register").click();
  const model = await until(async () => (await state(control)).list?.models.find(item =>
    item.kind === kind && !previous.has(item.modelId)), "registered " + kind);
  if (owner) assert.equal(model.characterId, owner);
  record("registered", model);
  return model;
}

export async function displayed(control, model) {
  const status = await until(async () => {
    const { status } = await state(control);
    if (status.requestedModelId !== model.modelId || status.loading) return false;
    if (status.errorMessage) throw new Error("Selection failed for " + model.kind);
    return status.displayedModelId === model.modelId && status.savedModelId === model.modelId && status;
  }, "displayed and saved " + model.kind, 45000);
  assert.equal(status.displayedKind, model.kind);
  if (model.kind === "2d") {
    await until(async () => {
      const view = await control.evaluate(() => window.runtimePlayer.stageView.getStatus());
      if (view.status === "error") throw new Error("2D Stage render failed");
      return ["ready", "warning"].includes(view.status);
    }, "2D Stage render", 20000);
  }
  return getView(control);
}

export async function choose(control, model, onClick) {
  await control.getByRole("combobox", { name: "Model", exact: true }).selectOption(model.modelId);
  onClick?.();
  await button(control, "Show on Stage").click();
  return displayed(control, model);
}
