import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { runtimeExportBridgeChannels } from "../../../preload/runtime-export-bridge-channels";
import { defaultStageFrame } from "../../../shared/stage-frame";
import { ThreeDTracking } from "../../controllers/tracking/three-d/three-d-tracking";
import * as outputs from "../../outputs/output-manager";
import { inspectLiveSpout2Sender } from "../../outputs/spout2/spout2-inspect";
import { createResetRuntimePlayerStageViewTransform } from "../../window-state/window-state-document";
import { createStageFramingStore } from "../framing/stage-framing-store";
import {
  startThreeDRuntime, ThreeDRuntimeError, type ThreeDRuntime, type ThreeDRuntimeOptions
} from "../three-d/three-d-runtime";
import { closeStages, isolateStages, launchStage } from "./stage-character.test-support";
import { writeStageExport } from "./stage-export.test-support";

vi.mock("../three-d/three-d-runtime", async load => ({
  ...await load<typeof import("../three-d/three-d-runtime")>(),
  startThreeDRuntime: vi.fn()
}));
vi.mock("../../outputs/spout2/spout2-output", () => ({
  createSpout2Output: () => ({
    senderName: "RiggingLab-Stage-test-" + randomUUID(),
    start: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn().mockResolvedValue(undefined)
  })
}));
vi.mock("../../outputs/spout2/spout2-inspect", () => ({
  inspectLiveSpout2Sender: vi.fn(() => { throw new Error("Unexpected live inspection"); }),
  inspectSpout2Sender: async (_helper: string, name: string) => ({ state: "absent", name })
}));

const fixture = new URL("../../../../../../packages/stage3d-format/Tests~/valid.stage3d.json", import.meta.url);
const valid = JSON.parse(await readFile(fixture, "utf8"));
const reset = createResetRuntimePlayerStageViewTransform();
const moved = { ...reset, zoomScale: 1.6, pan: { x: 22, y: -17 } };
const flatView = { ...reset, zoomScale: 2.1 };
const start = vi.mocked(startThreeDRuntime);
let root: string;
let flat: string;
let manifest: string;
let bundle: string;

function child(options: ThreeDRuntimeOptions) {
  const command = () => vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const runtime = {
    pid: 1, setOutput: vi.fn<ThreeDRuntime["setOutput"]>().mockResolvedValue(undefined),
    setFrame: command(), setPreview: command(),
    setView: vi.fn<ThreeDRuntime["setView"]>().mockResolvedValue(undefined),
    ping: command(), stop: command(), sendInput: vi.fn(), discardPendingInput: vi.fn()
  } satisfies ThreeDRuntime;
  return { options, runtime };
}

const children: ReturnType<typeof child>[] = [];
function newChild(options: ThreeDRuntimeOptions) {
  const instance = child(options);
  children.push(instance);
  return instance.runtime;
}

function gate() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "stage-three-d-"));
  flat = path.join(root, "2D");
  const directory = path.join(root, "3D");
  manifest = path.join(directory, "model.stage3d.json");
  bundle = path.join(directory, "avatar.bundle");
  await mkdir(directory);
  await writeFile(manifest, JSON.stringify(valid));
  await writeFile(bundle, "");
  isolateStages();
  children.length = 0;
  vi.mocked(inspectLiveSpout2Sender).mockClear();
  start.mockReset().mockImplementation(async options => newChild(options));
});

afterEach(async () => {
  await closeStages();
  vi.useRealTimers();
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

it("retains registration and usage until the current 3D owner confirms exit", async () => {
  const stage = await launchStage(root);
  const modelId = await stage.register(manifest, "Avatar", "3d");
  await stage.select(modelId);
  const remove = { action: "removeModel" as const, modelId, expectedRevision: 1, stopModelId: modelId };
  children[0]!.runtime.stop.mockRejectedValueOnce(new Error("still running"));
  expect(await stage.edit(remove)).toMatchObject({ result: "error" });
  expect((await stage.read()).list?.models[0]?.modelId).toBe(modelId);
  expect(await stage.edit(remove)).toMatchObject({ result: "saved" });
  expect(children[0]!.runtime.stop).toHaveBeenCalledTimes(2);
  expect((await stage.read()).list?.models).toHaveLength(0);
});

it("exchanges 2D and 3D, drains each pending view and restores the 3D selection after quit", async () => {
  const bind = vi.spyOn(ThreeDTracking.prototype, "bind");
  await writeStageExport(flat);
  const stage = await launchStage(root);
  const a = await stage.register(flat, "Portrait");
  const b = await stage.register(manifest, "Avatar", "3d");
  expect((await stage.read()).list?.models).toMatchObject([
    { modelId: a, kind: "2d" }, { modelId: b, kind: "3d" }
  ]);
  expect(await stage.select(a)).toEqual({ result: "loaded" });
  await stage.adjust(flatView);
  stage.previewSend.mockClear();
  expect(await stage.select(b)).toEqual({ result: "loaded" });
  const first = children[0]!;
  expect(first.options.configure).toMatchObject({
    modelId: valid.modelId, sha256: valid.sha256, frame: defaultStageFrame,
    previewVisible: true, senderName: expect.stringMatching(/^RiggingLab-Stage-test-/), view: reset
  });
  expect(bind).toHaveBeenCalledWith(first.runtime);
  expect(await stage.payload()).toBeNull();
  expect(stage.previewVisible()).toBe(false);
  await stage.adjust(flatView); // A late IPC edit from the hidden 2D window.
  expect(await stage.view()).toEqual(reset);
  expect(stage.previewSend).not.toHaveBeenCalledWith(runtimeExportBridgeChannels.loadedPayload, expect.anything());
  expect((await stage.read()).status).toMatchObject({
    requestedModelId: b, displayedModelId: b, displayedKind: "3d", savedModelId: b,
    supports3d: true, errorMessage: null, previewVisible: true
  });
  first.options.onViewChanged!(moved, first.options.configure.revision);
  expect(await stage.view()).toEqual(moved);
  expect(await stage.select(a)).toEqual({ result: "loaded" });
  expect(first.runtime.discardPendingInput).toHaveBeenCalledBefore(first.runtime.stop);
  expect(first.runtime.stop).toHaveBeenCalledOnce();
  expect(stage.previewVisible()).toBe(true);
  expect(await stage.payload()).toMatchObject({ summary: { packageId: "pkg_x" } });
  expect(await stage.view()).toEqual(flatView);
  expect(await stage.select(b)).toEqual({ result: "loaded" });
  const second = children[1]!;
  expect(second.options.configure.view).toEqual(moved);
  const finalView = { ...moved, zoomScale: 1.8 };
  second.options.onViewChanged!(finalView, second.options.configure.revision);
  await stage.quit();
  expect(second.runtime.stop).toHaveBeenCalledOnce();
  const saved = await createStageFramingStore(stage.slot).read();
  expect(saved.selectedModelId).toBe(b);
  expect(saved.framing.get(a)).toEqual(flatView);
  expect(saved.framing.get(b)).toEqual(finalView);
  const next = await launchStage(root);
  expect(await next.restore()).toMatchObject({ result: "not-configured" });
  expect(children[2]!.options.configure.view).toEqual(finalView);
  expect((await next.read()).status).toMatchObject({ displayedModelId: b, savedModelId: b });
  expect(await next.payload()).toBeNull();
});

it("keeps autonomous 2D live when its shared registry includes a tracking-only model", async () => {
  await writeStageExport(flat);
  const tracking = await launchStage(root);
  const a = await tracking.register(flat, "Portrait");
  const b = await tracking.register(manifest, "Avatar", "3d");
  const stage = await launchStage(root, "autonomousHost");
  expect(await stage.select(a)).toEqual({ result: "loaded" });
  await stage.adjust(flatView);
  expect(await stage.select(b)).toMatchObject({ result: "error", message: expect.any(String) });
  expect((await stage.read()).status).toMatchObject({ supports3d: false, displayedModelId: a, savedModelId: a });
  expect(await stage.view()).toEqual(flatView);
  expect(await stage.payload()).toMatchObject({ summary: { packageId: "pkg_x" } });
  expect(start).not.toHaveBeenCalled();
});

it("keeps preview closure local, reopens it on request and acknowledges a reset with a newer revision", async () => {
  const stage = await launchStage(root);
  const id = await stage.register(manifest, "Avatar", "3d");
  expect(await stage.select(id)).toEqual({ result: "loaded" });
  const { options, runtime } = children[0]!;
  options.onPreviewState!(false);
  expect((await stage.read()).status).toMatchObject({ previewVisible: false, displayedModelId: id });
  await stage.focusPreview();
  expect(runtime.setPreview).toHaveBeenCalledWith(true);
  expect((await stage.read()).status.previewVisible).toBe(true);
  const initial = options.configure.revision;
  options.onViewChanged!(moved, initial);
  await vi.waitFor(() => expect(runtime.setView).toHaveBeenCalledWith(moved, initial + 1));
  await stage.resetView();
  await vi.waitFor(() => expect(runtime.setView).toHaveBeenLastCalledWith(reset, initial + 2));
  options.onStaleView!();
  await vi.waitFor(() => expect(runtime.setView).toHaveBeenLastCalledWith(reset, initial + 3));
  expect(await stage.view()).toEqual(reset);
  expect(runtime.stop).not.toHaveBeenCalled();
});

it("reopens the same registration with a new hash and discards notifications from its previous child", async () => {
  const stage = await launchStage(root);
  const id = await stage.register(manifest, "Avatar", "3d");
  expect(await stage.select(id)).toEqual({ result: "loaded" });
  const old = children[0]!;
  const bytes = Buffer.from([1, 2, 3]);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  await writeFile(bundle, bytes);
  await writeFile(manifest, JSON.stringify({ ...valid, sha256 }));
  expect(await stage.select(id)).toEqual({ result: "loaded" });
  expect(old.runtime.stop).toHaveBeenCalledOnce();
  expect(children[1]!.options.configure.sha256).toBe(sha256);
  old.options.onPreviewState!(false);
  old.options.onInputTimeout!();
  old.options.onViewChanged!(moved, old.options.configure.revision);
  old.options.onFailure!(new Error("stale failure"));
  expect((await stage.read()).status).toMatchObject({
    displayedModelId: id, previewVisible: true, inputWarning: null, errorMessage: null
  });
  expect(await stage.view()).toEqual(reset);
  expect(children[1]!.runtime.stop).not.toHaveBeenCalled();
});

it("warns Control during an input ACK delay and clears the warning without restarting the model", async () => {
  const stage = await launchStage(root);
  const id = await stage.register(manifest, "Avatar", "3d");
  expect(await stage.select(id)).toEqual({ result: "loaded" });
  const { options, runtime } = children[0]!;
  options.onInputTimeout!();
  expect((await stage.read()).status).toMatchObject({
    displayedModelId: id, errorMessage: null, inputWarning: expect.stringMatching(/\S/)
  });
  options.onInputResumed!();
  expect((await stage.read()).status).toMatchObject({ displayedModelId: id, inputWarning: null });
  expect(start).toHaveBeenCalledOnce();
  expect(runtime.stop).not.toHaveBeenCalled();
});

it("leaves the previous saved ID intact on a missing executable and retries the failed 3D request", async () => {
  await writeStageExport(flat);
  const stage = await launchStage(root);
  const a = await stage.register(flat, "Portrait");
  const b = await stage.register(manifest, "Avatar", "3d");
  await stage.select(a);
  start.mockRejectedValueOnce(new Error("Runtime unavailable"));
  expect(await stage.select(b)).toMatchObject({ result: "error" });
  expect(await stage.payload()).toBeNull();
  expect((await stage.read()).status).toMatchObject({
    requestedModelId: b, displayedModelId: null, savedModelId: a,
    errorMessage: "Could not start Stage3D.exe. Check the 3D runtime installation and retry."
  });
  expect((await createStageFramingStore(stage.slot).read()).selectedModelId).toBe(a);
  expect(await stage.retry()).toMatchObject({ displayedModelId: b, savedModelId: b, errorMessage: null });
});

it("does not fall back to another character when a saved 3D model is missing at startup", async () => {
  await writeStageExport(flat);
  const stage = await launchStage(root);
  const a = await stage.register(flat, "Portrait");
  const b = await stage.register(manifest, "Avatar", "3d");
  await stage.select(a);
  expect(await stage.select(b)).toEqual({ result: "loaded" });
  await stage.quit();
  await rm(bundle);
  const next = await launchStage(root);
  await next.restore();
  expect(await next.payload()).toBeNull();
  expect((await next.read()).status).toMatchObject({
    requestedModelId: b, displayedModelId: null, savedModelId: b,
    errorMessage: "Could not load the 3D model. Check the registered files and retry."
  });
  expect(start).toHaveBeenCalledOnce();
  await writeFile(bundle, "");
  expect(await next.retry()).toMatchObject({ displayedModelId: b, errorMessage: null });
});

it("preserves unsaved 3D framing and keeps the same child during a settings retry", async () => {
  const stage = await launchStage(root);
  const id = await stage.register(manifest, "Avatar", "3d");
  const file = path.join(stage.slot, "stage-selection", "runtime-player.json");
  const original = await readFile(file);
  await writeFile(file, "{");
  expect(await stage.select(id)).toEqual({ result: "loaded" });
  expect((await stage.read()).status).toMatchObject({
    displayedModelId: id, savedModelId: null, warningMessage: expect.any(String)
  });
  const { options, runtime } = children[0]!;
  options.onViewChanged!(moved, options.configure.revision);
  expect((await stage.retry()).warningMessage).toBeTruthy();
  expect(await readFile(file, "utf8")).toBe("{");
  await writeFile(file, original);
  expect(await stage.retry()).toMatchObject({
    displayedModelId: id, savedModelId: id, warningMessage: null
  });
  expect((await createStageFramingStore(stage.slot).read()).framing.get(id)).toEqual(moved);
  expect(start).toHaveBeenCalledOnce();
  expect(runtime.stop).not.toHaveBeenCalled();
});

it.each([
  [new Error("3D IPC disconnected at /private/path"),
    "Lost connection to the 3D runtime. Choose Retry Selection to restart it."],
  [new ThreeDRuntimeError("RENDER_FAILED"), "[RENDER_FAILED] The 3D runtime could not render the model."]
] as const)("reports a safe diagnostic for %s, unbinds input and restarts on retry", async (failure, errorMessage) => {
  const stage = await launchStage(root);
  const id = await stage.register(manifest, "Avatar", "3d");
  expect(await stage.select(id)).toEqual({ result: "loaded" });
  const { options, runtime } = children[0]!;
  options.onFailure!(failure);
  await vi.waitFor(async () => expect((await stage.read()).status).toMatchObject({
    requestedModelId: id, displayedModelId: null, savedModelId: id, errorMessage
  }));
  expect(runtime.discardPendingInput).toHaveBeenCalled();
  expect(await stage.retry()).toMatchObject({ displayedModelId: id, errorMessage: null });
  expect(start).toHaveBeenCalledTimes(2);
});

it("never attaches or saves a late 3D child after a newer 2D selection", async () => {
  await writeStageExport(flat);
  const bind = vi.spyOn(ThreeDTracking.prototype, "bind");
  const stage = await launchStage(root);
  const a = await stage.register(flat, "Portrait");
  const b = await stage.register(manifest, "Avatar", "3d");
  const peer = await launchStage(root, "autonomousHost");
  const ready = gate();
  start.mockImplementationOnce(async options => {
    await ready.promise;
    return newChild(options);
  });
  const stale = stage.select(b);
  let latest;
  try {
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    expect(await peer.edit({ action: "removeModel", modelId: b, expectedRevision: 2 }))
      .toMatchObject({ result: "error", message: expect.stringContaining("使用中") });
    expect((await stage.read()).status).toMatchObject({
      requestedModelId: b, displayedModelId: null, savedModelId: null, loading: true
    });
    latest = stage.select(a);
    await vi.waitFor(async () => expect((await stage.read()).status.requestedModelId).toBe(a));
    expect(start.mock.calls[0]![0].signal?.aborted).toBe(true);
  } finally {
    ready.release();
  }
  expect(await stale).toEqual({ result: "superseded" });
  expect(await latest).toEqual({ result: "loaded" });
  expect(children[0]!.runtime.stop).toHaveBeenCalledOnce();
  expect(bind).not.toHaveBeenCalled();
  const saved = await createStageFramingStore(stage.slot).read();
  expect(saved.selectedModelId).toBe(a);
  expect(saved.framing.has(b)).toBe(false);
  expect(await peer.edit({ action: "removeModel", modelId: b, expectedRevision: 2 })).toMatchObject({ result: "saved" });
});

it("waits for the same child stop when quit interrupts an exchange", async () => {
  await writeStageExport(flat);
  const stage = await launchStage(root);
  const a = await stage.register(flat, "Portrait");
  const b = await stage.register(manifest, "Avatar", "3d");
  expect(await stage.select(b)).toEqual({ result: "loaded" });
  const { runtime, options } = children[0]!;
  options.onViewChanged!(moved, options.configure.revision);
  const exited = gate();
  runtime.stop.mockReturnValue(exited.promise);
  const changing = stage.select(a);
  const completed = vi.fn();
  let quitting;
  try {
    await vi.waitFor(() => expect(runtime.stop).toHaveBeenCalledOnce());
    quitting = stage.quit().then(completed);
    await vi.advanceTimersByTimeAsync(1000);
    expect(completed).not.toHaveBeenCalled();
  } finally {
    exited.release();
  }
  await quitting;
  expect(await changing).toEqual({ result: "superseded" });
  expect(runtime.stop).toHaveBeenCalledOnce();
  const saved = await createStageFramingStore(stage.slot).read();
  expect(saved.selectedModelId).toBe(b);
  expect(saved.framing.get(b)).toEqual(moved);
});

it.each(["frame", "output"] as const)(
  "revokes a superseded 3D sender before its pending %s operation completes",
  async operation => {
    await writeStageExport(flat);
    const createManager = vi.spyOn(outputs, "createOutputManager");
    const stage = await launchStage(root);
    const manager = createManager.mock.results[0]!.value as outputs.OutputManager;
    const handoff = vi.spyOn(manager, "setRuntime");
    const twoD = vi.mocked(createManager.mock.calls[0]![0].spout2.start);
    await manager.restore();
    await manager.setEnabled("spout2", true);
    expect(twoD).not.toHaveBeenCalled();
    const a = await stage.register(flat, "Portrait");
    const b = await stage.register(manifest, "Avatar", "3d");
    const blocked = gate();
    start.mockImplementationOnce(async options => {
      const runtime = newChild(options);
      if (operation === "frame") runtime.setFrame.mockReturnValueOnce(blocked.promise);
      else runtime.setOutput.mockReturnValueOnce(blocked.promise);
      return runtime;
    });
    const stale = stage.select(b);
    let latest;
    try {
      await vi.waitFor(() => {
        const runtime = children[0]!.runtime;
        expect(operation === "frame" ? runtime.setFrame : runtime.setOutput).toHaveBeenCalledOnce();
      });
      expect(handoff).toHaveBeenLastCalledWith({ kind: "3d", runtime: children[0]!.runtime });
      latest = stage.select(a);
      await vi.waitFor(() => expect(handoff).toHaveBeenLastCalledWith(null));
      expect(twoD).not.toHaveBeenCalled();
    } finally {
      blocked.release();
    }
    expect(await stale).toEqual({ result: "superseded" });
    expect(await latest).toEqual({ result: "loaded" });
    const runtime = children[0]!.runtime;
    expect(runtime.setOutput.mock.calls).toEqual(operation === "frame" ? [] : [[true], [false]]);
    expect(inspectLiveSpout2Sender).not.toHaveBeenCalled();
    expect(runtime.stop).toHaveBeenCalledBefore(twoD);
    expect(twoD).toHaveBeenCalledOnce();
    expect((await stage.read()).status).toMatchObject({ displayedModelId: a, savedModelId: a });
  }
);
