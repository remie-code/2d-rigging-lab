import type { BrowserWindowConstructorOptions } from "electron";
import {
  runtimePlayerStageWindowTitle,
  type RuntimePlayerWindowBounds
} from "../../preload/runtime-player-bridge-contract";

export const controlWindowDefaultBounds = {
  width: 440,
  height: 332,
  minWidth: 440,
  minHeight: 332
} as const;

export const stageWindowDefaultBounds = {
  width: 720,
  height: 900,
  minWidth: 360,
  minHeight: 480
} as const;

export function createControlWindowOptions(
  preloadFilePath: string,
  restoredBounds?: RuntimePlayerWindowBounds,
  options: {
    readonly title?: string;
    readonly height?: number;
    readonly workArea?: RuntimePlayerWindowBounds;
  } = {}
): BrowserWindowConstructorOptions {
  const { workArea, height = controlWindowDefaultBounds.height } = options;
  const width = controlWindowDefaultBounds.width;
  const position = restoredBounds && {
    x: workArea ? Math.max(workArea.x, Math.min(restoredBounds.x, workArea.x + workArea.width - width)) : restoredBounds.x,
    y: workArea ? Math.max(workArea.y, Math.min(restoredBounds.y, workArea.y + workArea.height - height)) : restoredBounds.y
  };
  return {
    ...position,
    width, height, minWidth: width, minHeight: height,
    frame: false,
    // Avoid the invisible Windows resize border shrinking the fixed control viewport.
    thickFrame: false,
    useContentSize: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    title: options.title ?? "Runtime Player",
    show: false,
    backgroundColor: "#14161b",
    webPreferences: {
      preload: preloadFilePath,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false
    }
  };
}

export function createStageWindowOptions(
  preloadFilePath: string,
  restoredBounds?: RuntimePlayerWindowBounds,
  options: {
    readonly alwaysOnTop?: boolean;
    readonly title?: string;
  } = {}
): BrowserWindowConstructorOptions {
  return {
    ...createRestoredBoundsOptions(
      stageWindowDefaultBounds,
      restoredBounds
    ),
    title: options.title ?? runtimePlayerStageWindowTitle,
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    alwaysOnTop: options.alwaysOnTop ?? false,
    backgroundColor: "#00000000",
    webPreferences: {
      preload: preloadFilePath,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
      backgroundThrottling: false
    }
  };
}

function createRestoredBoundsOptions(
  defaults: typeof stageWindowDefaultBounds,
  restoredBounds: RuntimePlayerWindowBounds | undefined
): Pick<
  BrowserWindowConstructorOptions,
  "x" | "y" | "width" | "height" | "minWidth" | "minHeight"
> {
  if (restoredBounds === undefined) {
    return defaults;
  }

  return {
    x: restoredBounds.x,
    y: restoredBounds.y,
    width: Math.max(defaults.minWidth, restoredBounds.width),
    height: Math.max(defaults.minHeight, restoredBounds.height),
    minWidth: defaults.minWidth,
    minHeight: defaults.minHeight
  };
}
