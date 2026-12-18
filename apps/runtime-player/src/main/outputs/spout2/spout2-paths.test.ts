import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { resolveSpout2Paths } from "./spout2-paths";

vi.mock("electron", () => ({ app: { isPackaged: false } }));

describe("Spout2 paths", () => {
  const root = path.resolve("Runtime Player");
  const resourcesPath = path.join(root, "resources");

  it("finds the development sender relative to the bundled main entry", () => {
    expect(resolveSpout2Paths({
      mainDirectory: path.join(root, "out/main"),
      resourcesPath
    })).toEqual({
      preloadPath: path.join(root, "out/preload/spout2-preload.cjs"),
      helperPath: path.join(root, "native/spout2/out/production/spout2-sender.exe")
    });
  });

  it("keeps the packaged preload in app.asar and the executable outside it", () => {
    expect(resolveSpout2Paths({
      mainDirectory: path.join(resourcesPath, "app.asar/out/main"),
      isPackaged: true,
      resourcesPath
    })).toEqual({
      preloadPath: path.join(resourcesPath, "app.asar/out/preload/spout2-preload.cjs"),
      helperPath: path.join(resourcesPath, "spout2/spout2-sender.exe")
    });
  });
});
