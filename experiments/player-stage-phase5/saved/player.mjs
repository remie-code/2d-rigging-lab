// Only resolve workspace TypeScript for the storage and image probes. No Player launch.
import { readFileSync } from "node:fs";
import { registerHooks, stripTypeScriptTypes } from "node:module";

export async function playerApis(images = false) {
  const src = new URL("../../../apps/runtime-player/src/", import.meta.url);
  const packages = new URL("../../../packages/", import.meta.url);
  const hook = registerHooks({
    resolve(id, context, next) {
      if (id.startsWith(".") && context.parentURL?.startsWith(src.href)) return next(id + ".ts", context);
      if (id.startsWith(".") && context.parentURL?.startsWith(packages.href) && id.endsWith(".js")) {
        return next(id.slice(0, -3) + ".ts", context);
      }
      return next(id, context);
    },
    load(url, context, next) {
      if ((url.startsWith(src.href) || url.startsWith(packages.href)) && url.endsWith(".ts")) {
        return { shortCircuit: true, format: "module",
          source: stripTypeScriptTypes(readFileSync(new URL(url), "utf8"), { mode: "transform" }) };
      }
      return next(url, context);
    }
  });
  try {
    const api = {};
    for (const name of ["characters/character-registry", ...(images ? ["stage/selection/character-edit"] :
      ["stage/selection/stage-selection", "window-state/window-state-store", "window-state/window-state-document",
        "models/two-d/mapping/profiles/model-mapping-profile-parser"])]) {
      Object.assign(api, await import(new URL("main/" + name + ".ts", src)));
    }
    return api;
  } finally {
    hook.deregister();
  }
}
