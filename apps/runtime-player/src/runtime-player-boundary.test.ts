import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { isBuiltin } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const sourceRoot = path.dirname(fileURLToPath(import.meta.url));
const mainRoot = path.join(sourceRoot, "main");
const controlRoot = path.join(sourceRoot, "control");
const settingsRoot = path.join(sourceRoot, "settings");
const stageRoot = path.join(sourceRoot, "stage");
const outputsRoot = path.join(sourceRoot, "outputs");
const twoDRoot = path.join(sourceRoot, "runtimes", "two-d");
const displayRoots = [controlRoot, settingsRoot, stageRoot, outputsRoot];
const rendererRoots = [...displayRoots, twoDRoot];

describe("Runtime Player process boundaries", () => {
  const twoDFiles = collectProductionFiles(twoDRoot);
  const stageFiles = [
    ...collectProductionFiles(stageRoot),
    ...twoDFiles,
    ...(existsSync(outputsRoot) ? collectProductionFiles(outputsRoot) : [])
  ];

  it("includes the 2D evaluator and canvas renderer in Stage checks", () => {
    expect(stageFiles).toContain(
      path.join(twoDRoot, "evaluation", "runtime-export-pose-evaluator.ts")
    );
    expect(stageFiles).toContain(
      path.join(twoDRoot, "renderer", "static-stage-canvas-renderer.ts")
    );
  });

  it("keeps renderer and shared files away from main, Node and raw Electron APIs", () => {
    const files = [
      ...collectProductionFiles(path.join(sourceRoot, "shared")),
      ...collectProductionFiles(controlRoot),
      ...collectProductionFiles(settingsRoot),
      ...stageFiles
    ];

    for (const filePath of files) {
      const source = readFileSync(filePath, "utf8");

      for (const specifier of importSpecifiers(source)) {
        const message = `${filePath} imports ${specifier}`;
        expect(specifier, filePath).not.toMatch(/^(electron(?:\/|$)|node:)/);
        expect(isBuiltin(specifier), message).toBe(false);
        expect(importsFrom([mainRoot], filePath, specifier), message).toBe(false);
      }
      expect(source, filePath).not.toContain("ipcRenderer");
      expect(source, filePath).not.toContain("BrowserWindow");
    }
  });

  it("keeps the 2D runtime independent of Control, Stage windows and outputs", () => {
    for (const filePath of twoDFiles) {
      for (const specifier of importSpecifiers(readFileSync(filePath, "utf8"))) {
        expect(
          importsFrom(displayRoots, filePath, specifier),
          `${filePath} imports ${specifier}`
        ).toBe(false);
      }
    }
  });

  it("keeps Stage production files free of setup and debug controls", () => {
    for (const filePath of stageFiles) {
      const source = readFileSync(filePath, "utf8");
      expect(source, filePath).not.toContain("<button");
      expect(source, filePath).not.toContain("Debug");
      expect(source, filePath).not.toContain("Connect");
      expect(source, filePath).not.toContain("Runtime Export");
    }
  });

  it("keeps Stage production files away from raw tracking input", () => {
    for (const filePath of stageFiles) {
      const source = readFileSync(filePath, "utf8");
      expect(source, filePath).not.toContain("TrackingFrame");
      expect(source, filePath).not.toContain("rawFrame");
      expect(source, filePath).not.toContain("blendshapes");
    }
  });

  it("uses a minimal Stage preload bridge instead of the Control API", () => {
    const stageWindowApp = readFileSync(
      path.join(sourceRoot, "stage", "stage-window-app.tsx"),
      "utf8"
    );
    const stageBridgeContract = readFileSync(
      path.join(sourceRoot, "preload", "runtime-player-stage-bridge-contract.ts"),
      "utf8"
    );
    const stageBridge = readFileSync(
      path.join(sourceRoot, "preload", "runtime-player-stage-bridge.ts"),
      "utf8"
    );
    const windowManagement = readFileSync(
      path.join(sourceRoot, "main", "window-management", "runtime-player-windows.ts"),
      "utf8"
    );

    expect(stageWindowApp).toContain("window.runtimePlayerStage");
    expect(stageWindowApp).not.toContain("window.runtimePlayer.");
    expect(stageBridge).toContain("runtimePlayerStage");
    expect(windowManagement).toContain("getControlPreloadFilePath");
    expect(windowManagement).toContain("getStagePreloadFilePath");

    for (const source of [stageBridgeContract, stageBridge]) {
      expect(source).not.toContain("RuntimePlayerInputApi");
      expect(source).not.toContain("RuntimePlayerInputProfileApi");
      expect(source).not.toContain("RuntimePlayerModelMappingApi");
      expect(source).not.toContain("RuntimePlayerApi");
      expect(source).not.toContain("inputProfile");
      expect(source).not.toContain("modelMapping");
      expect(source).not.toContain("getDiagnostics");
      expect(source).not.toContain("copyDiagnostics");
      expect(source).not.toContain("openDirectory");
      expect(source).not.toContain("TrackingFrame");
      expect(source).not.toContain("rawFrame");
      expect(source).not.toContain("blendshapes");
    }
  });

  it("keeps the main process away from React and renderer modules", () => {
    const mainFiles = collectProductionFiles(mainRoot);

    for (const filePath of mainFiles) {
      const source = readFileSync(filePath, "utf8");

      for (const specifier of importSpecifiers(source)) {
        expect(specifier, filePath).not.toMatch(/^react/);
        expect(
          importsFrom(rendererRoots, filePath, specifier),
          `${filePath} imports ${specifier}`
        ).toBe(false);
      }
    }
  });

  it("checks re-exports, side effects and literal dynamic dependencies too", () => {
    expect(importSpecifiers(`
      export type { View } from "../../../stage";
      import "electron";
      const fs = require("fs");
      const renderer = import("../control?raw");
    `)).toEqual(["../../../stage", "electron", "fs", "../control"]);
  });

  it("distinguishes main siblings from renderer imports at any depth", () => {
    const entry = path.join(mainRoot, "main.ts");
    const sibling = path.join(mainRoot, "outputs", "sender.ts");
    const nested = path.join(mainRoot, "stage", "selection", "load.ts");
    expect(importsFrom(rendererRoots, entry, "../stage")).toBe(true);
    expect(importsFrom(rendererRoots, sibling, "../stage/session")).toBe(false);
    expect(importsFrom(rendererRoots, sibling, "../control-channel/server")).toBe(false);
    expect(importsFrom(rendererRoots, nested, "../../outputs/sender")).toBe(false);
    expect(importsFrom(rendererRoots, nested, "../../../stage/stage-window-app")).toBe(true);
    expect(importsFrom(rendererRoots, nested, "../../../control")).toBe(true);
    expect(importsFrom(rendererRoots, nested, "../../../settings")).toBe(true);
    expect(importsFrom(rendererRoots, nested, "../../../runtimes/two-d/evaluation")).toBe(true);
    expect(importsFrom(rendererRoots, nested, "../../../outputs/spout2")).toBe(true);
  });

  it("distinguishes Spout2 rendering from its main and preload modules", () => {
    const spout = path.join(outputsRoot, "spout2", "render.ts");
    const canvas = path.join(twoDRoot, "renderer", "static-stage-canvas-renderer.ts");
    expect(importsFrom([mainRoot], spout, "../../main/outputs/spout2")).toBe(true);
    expect(importsFrom([mainRoot], spout, "../../preload/spout2-contract")).toBe(false);
    expect(importsFrom(displayRoots, canvas, "../../../outputs/spout2")).toBe(true);
    expect(importsFrom(displayRoots, canvas, "../evaluation")).toBe(false);
  });
});

function importSpecifiers(source: string): string[] {
  return ts.preProcessFile(source, true, true).importedFiles
    .map((file) => file.fileName.replace(/[?#].*$/, ""));
}

function importsFrom(roots: string[], filePath: string, specifier: string): boolean {
  if (!specifier.startsWith(".") && !path.isAbsolute(specifier)) {
    return false;
  }
  const target = path.resolve(path.dirname(filePath), specifier);
  return roots.some((root) => {
    const relative = path.relative(root, target);
    return (
      relative !== ".." &&
      !relative.startsWith(".." + path.sep) &&
      !path.isAbsolute(relative)
    );
  });
}

function collectProductionFiles(directoryPath: string): string[] {
  const entries = readdirSync(directoryPath, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const entryPath = path.join(directoryPath, entry.name);

    if (entry.isDirectory()) {
      files.push(...collectProductionFiles(entryPath));
      continue;
    }

    if (
      statSync(entryPath).isFile() &&
      /\.(ts|tsx)$/.test(entry.name) &&
      !entry.name.endsWith(".test.ts")
    ) {
      files.push(entryPath);
    }
  }

  return files;
}
