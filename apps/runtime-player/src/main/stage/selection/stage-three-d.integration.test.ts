import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { runtimeExportBridgeChannels } from "../../../preload/runtime-export-bridge-channels";
import { autonomousThreeDUnsupported } from "../../../preload/character-bridge-contract";
import { defaultStageFrame } from "../../../shared/stage-frame";
import { ThreeDTracking } from "../../controllers/tracking/three-d/three-d-tracking";
import * as outputs from "../../outputs/output-manager";
import { inspectLiveSpout2Sender } from "../../outputs/spout2/spout2-inspect";
import { createResetRuntimePlayerStageViewTransform } from "../../window-state/window-state-document";
import { createStageFramingStore } from "../framing/stage-framing-store";
import {
  startThreeDRuntime, ThreeDRuntimeError, type ThreeDRuntime, type ThreeDRuntimeOptions,
  type ThreeDAutonomousChannel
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

function autonomousChild() {
  const driver = {
    activate: vi.fn<ThreeDAutonomousChannel["activate"]>().mockResolvedValue({
      speechIds: [], neutralIds: [], faceRoles: ["Blink", "EyeSmile"],
      fingers: false, sleeves: false, legs: false, chinRight: false, gaze: false
    }),
    sendFrame: vi.fn<ThreeDAutonomousChannel["sendFrame"]>().mockReturnValue(true),
    sendEvent: vi.fn<ThreeDAutonomousChannel["sendEvent"]>().mockReturnValue(true),
    close: vi.fn()
  };
  start.mockImplementationOnce(async options => Object.assign(newChild(options), { autonomous: driver }));
  return driver;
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
  expect(first.runtime.setFrame).toHaveBeenCalledBefore(bind);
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

it("keeps the saved 2D selection on an unsupported child and retries autonomous 3D without tracking", async () => {
  const bind = vi.spyOn(ThreeDTracking.prototype, "bind");
  await writeStageExport(flat);
  const tracking = await launchStage(root);
  const a = await tracking.register(flat, "Portrait");
  const b = await tracking.register(manifest, "Avatar", "3d");
  const stage = await launchStage(root, "autonomousHost");
  expect(await stage.select(a)).toEqual({ result: "loaded" });
  await stage.adjust(flatView);
  expect(await stage.select(b)).toEqual({ result: "error", message: autonomousThreeDUnsupported });
  expect((await stage.read()).status).toMatchObject({
    supports3d: true, displayedModelId: null, requestedModelId: b, savedModelId: a
  });
  expect(children[0]!.runtime.stop).toHaveBeenCalledOnce();
  expect(children[0]!.runtime.setFrame).not.toHaveBeenCalled();
  const driver = autonomousChild();
  expect(await stage.retry()).toMatchObject({ errorMessage: null, displayedModelId: b, savedModelId: b });
  expect(driver.activate).toHaveBeenCalledWith({
    root: path.join(stage.slot, "stage3d-motions"), speech: [], neutral: []
  }, expect.any(Function));
  expect(driver.sendFrame).toHaveBeenCalledWith({
    frameSeq: 1, mouth: { a: 0, i: 0, u: 0, e: 0, o: 0, open: 0 }, neutral: null, gaze: null
  });
  expect(await stage.payload()).toBeNull();
  await vi.advanceTimersByTimeAsync(48);
  expect(driver.sendFrame.mock.calls.map(([frame]) => frame.frameSeq)).toEqual([1, 2, 3, 4]);
  expect(bind).not.toHaveBeenCalled();
  expect(children[1]!.runtime.sendInput).not.toHaveBeenCalled();
  children[1]!.options.onViewChanged!(moved, 1);
  await stage.quit();
  expect(driver.close).toHaveBeenCalledBefore(children[1]!.runtime.stop);
  const restored = autonomousChild();
  const next = await launchStage(root, "autonomousHost");
  await next.restore();
  expect((await next.read()).status).toMatchObject({ displayedModelId: b, displayedKind: "3d", savedModelId: b });
  expect(children[2]!.options.configure.view).toEqual(moved);
  expect(restored.sendFrame).toHaveBeenCalledOnce();
  expect(await next.select(a)).toEqual({ result: "loaded" });
  expect(await next.view()).toEqual(flatView);
  expect(await next.payload()).toMatchObject({ summary: { packageId: "pkg_x" } });
  await vi.advanceTimersByTimeAsync(50);
  expect(restored.sendFrame).toHaveBeenCalledOnce();
  expect(driver.sendFrame).toHaveBeenCalledTimes(4);
});

it("hands the same enabled Spout2 name and frame to autonomous 3D and back to 2D", async () => {
  await writeStageExport(flat);
  const createManager = vi.spyOn(outputs, "createOutputManager");
  const stage = await launchStage(root, "autonomousHost");
  const manager = createManager.mock.results[0]!.value as outputs.OutputManager;
  const twoD = createManager.mock.calls[0]![0].spout2;
  const frame = { ...defaultStageFrame, logicalWidth: 1620, pixelHeight: 1280 };
  await manager.restore();
  await manager.setFrame(frame);
  await manager.setEnabled("spout2", true);
  const a = await stage.register(flat, "Portrait");
  const b = await stage.register(manifest, "Avatar", "3d");
  expect(await stage.select(a)).toEqual({ result: "loaded" });
  const status = { senderName: twoD.senderName, frame, spout2: { enabled: true, state: "running" } };
  expect(manager.getStatus()).toMatchObject(status);
  const close = vi.fn(async () => {});
  const rejected = autonomousChild();
  rejected.activate.mockRejectedValueOnce(new Error("Activation failed"));
  expect(await stage.select(b)).toMatchObject({ result: "error" });
  expect(children[0]!.runtime.setOutput).not.toHaveBeenCalled();
  expect(children[0]!.runtime.setFrame).not.toHaveBeenCalled();
  expect(rejected.sendFrame).not.toHaveBeenCalled();
  expect(manager.getStatus()).toMatchObject({ senderName: twoD.senderName, frame, spout2: { enabled: true } });
  vi.mocked(inspectLiveSpout2Sender).mockImplementationOnce((_helper, name) => ({
    ready: Promise.resolve({ state: "present", name, width: frame.pixelWidth, height: frame.pixelHeight, dxgiFormat: 28 }),
    close
  }));
  const driver = autonomousChild();
  expect(await stage.select(b)).toEqual({ result: "loaded" });
  const { runtime, options } = children[1]!;
  expect(options.configure).toMatchObject({ senderName: twoD.senderName, frame });
  expect(runtime.setFrame).toHaveBeenCalledWith(frame);
  expect(runtime.setOutput).toHaveBeenCalledWith(true);
  expect(driver.sendFrame).toHaveBeenCalledBefore(runtime.setOutput);
  expect(twoD.stop).toHaveBeenCalledBefore(runtime.setOutput);
  expect(manager.getStatus()).toMatchObject(status);
  vi.mocked(twoD.start).mockClear();
  expect(await stage.select(a)).toEqual({ result: "loaded" });
  expect(runtime.setOutput.mock.calls).toEqual([[true], [false]]);
  expect(driver.close).toHaveBeenCalledBefore(close);
  expect(close).toHaveBeenCalledBefore(runtime.stop);
  expect(runtime.stop).toHaveBeenCalledBefore(vi.mocked(twoD.start));
  expect(manager.getStatus()).toMatchObject(status);
});

it("reconnects autonomous 3D once after exit, retaining the sender, frame and unsaved framing", async () => {
  const createManager = vi.spyOn(outputs, "createOutputManager");
  const stage = await launchStage(root, "autonomousHost");
  const manager = createManager.mock.results[0]!.value as outputs.OutputManager;
  const id = await stage.register(manifest, "Avatar", "3d");
  const frame = { ...defaultStageFrame, logicalWidth: 1620, pixelHeight: 1280 };
  await manager.restore();
  await manager.setFrame(frame);
  await manager.setEnabled("spout2", true);
  const senderName = manager.getStatus().senderName;
  const close = vi.fn(async () => {});
  vi.mocked(inspectLiveSpout2Sender).mockImplementation((_helper, name) => ({
    ready: Promise.resolve({ state: "present", name, width: frame.pixelWidth, height: frame.pixelHeight, dxgiFormat: 28 }),
    close
  }));
  const old = autonomousChild();
  const next = autonomousChild();
  expect(await stage.select(id)).toEqual({ result: "loaded" });
  const first = children[0]!;
  first.options.onViewChanged!(moved, 1);
  first.options.onInputTimeout!();
  const exiting = gate();
  first.runtime.stop.mockReturnValue(exiting.promise);
  first.options.onFailure!(new Error("disconnected"));
  const sent = old.sendFrame.mock.calls.length;
  try {
    await vi.waitFor(() => expect(first.runtime.stop).toHaveBeenCalledOnce());
    expect(old.close).toHaveBeenCalledBefore(close);
    expect(close).toHaveBeenCalledBefore(first.runtime.stop);
    expect(first.runtime.setOutput.mock.calls).toEqual([[true], [false]]);
    expect(start).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(64);
    expect(old.sendFrame).toHaveBeenCalledTimes(sent);
  } finally {
    exiting.release();
  }
  await vi.waitFor(() => expect(manager.getStatus().spout2.state).toBe("running"));
  const second = children[1]!;
  expect(second.options.configure).toMatchObject({ frame, senderName, view: moved, sha256: valid.sha256 });
  expect(next.activate).toHaveBeenCalledOnce();
  expect(next.sendFrame.mock.calls[0]?.[0].frameSeq).toBe(1);
  expect(next.sendFrame).toHaveBeenCalledBefore(second.runtime.setOutput);
  first.options.onViewChanged!(reset, 2);
  first.options.onFailure!(new Error("stale"));
  await vi.advanceTimersByTimeAsync(50);
  expect(await stage.view()).toEqual(moved);
  expect(old.sendFrame).toHaveBeenCalledTimes(sent);
  expect(next.sendFrame.mock.calls.length).toBeGreaterThan(1);
  expect((await stage.read()).status).toMatchObject({ displayedModelId: id, inputWarning: null, errorMessage: null });
  second.options.onFailure!(new Error("again"));
  await vi.waitFor(async () => expect((await stage.read()).status).toMatchObject({
    displayedModelId: null, savedModelId: id, requestedModelId: id, errorMessage: expect.stringContaining("Retry")
  }));
  expect(start).toHaveBeenCalledTimes(2);
  const manual = autonomousChild();
  expect(await stage.retry()).toMatchObject({ displayedModelId: id, errorMessage: null });
  expect(manual.activate).toHaveBeenCalledOnce();
  expect(children[2]!.options.configure).toMatchObject({ frame, senderName, view: moved });
});

it.each(["restart", "exit"] as const)("requires a manual retry after a failed autonomous %s", async failure => {
  const stage = await launchStage(root, "autonomousHost");
  const id = await stage.register(manifest, "Avatar", "3d");
  const driver = autonomousChild();
  await stage.select(id);
  const first = children[0]!;
  if (failure === "exit") first.runtime.stop.mockRejectedValue(new Error("still running"));
  else start.mockRejectedValueOnce(new Error("cannot restart"));
  driver.sendFrame.mockReturnValue(false);
  await vi.advanceTimersByTimeAsync(18);
  await vi.waitFor(async () => expect((await stage.read()).status).toMatchObject({
    displayedModelId: null, savedModelId: id, requestedModelId: id, errorMessage: expect.stringMatching(/\S/)
  }));
  expect(start).toHaveBeenCalledTimes(failure === "exit" ? 1 : 2);
  if (failure === "exit") {
    const peer = await launchStage(root);
    expect(await peer.edit({ action: "removeModel", modelId: id, expectedRevision: 1 }))
      .toMatchObject({ result: "error", message: expect.stringContaining("使用中") });
    first.runtime.stop.mockResolvedValue(undefined);
  }
  const manual = autonomousChild();
  expect(await stage.retry()).toMatchObject({ displayedModelId: id, errorMessage: null });
  expect(manual.activate).toHaveBeenCalledOnce();
});

it.each(["quit", "replace", "stop"] as const)("cancels an autonomous restart on %s before accepting late input", async action => {
  await writeStageExport(flat);
  const stage = await launchStage(root, "autonomousHost");
  const flatId = await stage.register(flat, "Portrait");
  const id = await stage.register(manifest, "Avatar", "3d");
  autonomousChild();
  await stage.select(id);
  const next = autonomousChild();
  const ready = gate();
  const activate = next.activate.getMockImplementation()!;
  next.activate.mockImplementationOnce(async approval => {
    await ready.promise;
    return activate(approval);
  });
  children[0]!.options.onFailure!(new Error("disconnected"));
  let pending;
  try {
    await vi.waitFor(() => expect(next.activate).toHaveBeenCalledOnce());
    pending = action === "quit" ? stage.quit() : action === "replace" ? stage.select(flatId) :
      stage.edit({ action: "removeModel", modelId: id, expectedRevision: 2, stopModelId: id });
    await vi.waitFor(() => expect(next.close).toHaveBeenCalled());
  } finally {
    ready.release();
  }
  const result = await pending;
  if (action === "replace") {
    expect(result).toEqual({ result: "loaded" });
    expect((await stage.read()).status.displayedModelId).toBe(flatId);
  }
  if (action === "stop") expect(result).toMatchObject({ result: "saved" });
  expect(start).toHaveBeenCalledTimes(2);
  expect(next.sendFrame).not.toHaveBeenCalled();
  expect(children[1]!.runtime.setFrame).not.toHaveBeenCalled();
  expect(children[1]!.runtime.stop).toHaveBeenCalledOnce();
});

it.each([true, false])("retires a reconnect interrupted by a refused checkpoint (exit confirmed: %s)", async confirmed => {
  const stage = await launchStage(root, "autonomousHost");
  const modelId = await stage.register(manifest, "Avatar", "3d");
  const first = autonomousChild();
  await stage.select(modelId);
  const file = path.join(stage.slot, "stage-selection", "runtime-player.json");
  const original = await readFile(file);
  const remove = { action: "removeModel" as const, expectedRevision: 1, modelId, stopModelId: modelId };
  await writeFile(file, "{");
  // A refusal with an uninterrupted child must leave it running.
  expect(await stage.edit(remove)).toMatchObject({ result: "error" });
  expect((await stage.read()).status.displayedModelId).toBe(modelId);
  expect(first.close).not.toHaveBeenCalled();
  const next = autonomousChild();
  const ready = gate();
  const activate = next.activate.getMockImplementation()!;
  next.activate.mockImplementationOnce(async approval => {
    await ready.promise;
    return activate(approval);
  });
  children[0]!.options.onFailure!(new Error("disconnected"));
  let pending;
  try {
    await vi.waitFor(() => expect(next.activate).toHaveBeenCalledOnce());
    if (!confirmed) children[1]!.runtime.stop.mockRejectedValue(new Error("still running"));
    pending = stage.edit(remove);
    await vi.waitFor(() => expect(next.close).toHaveBeenCalledOnce());
  } finally {
    ready.release();
  }
  expect(await pending).toMatchObject({ result: "error" });
  expect(await stage.read()).toMatchObject({
    list: { models: [{ modelId }] },
    status: { displayedModelId: null, requestedModelId: modelId, errorMessage: expect.stringContaining("Retry") }
  });
  expect(await readFile(file, "utf8")).toBe("{");
  await writeFile(file, original);
  const interrupted = children[1]!.runtime;
  expect(interrupted.stop).toHaveBeenCalledOnce();
  expect(next.sendFrame).not.toHaveBeenCalled();
  expect(interrupted.setFrame).not.toHaveBeenCalled();
  expect(start).toHaveBeenCalledTimes(2);
  if (!confirmed) {
    const peer = await launchStage(root);
    expect(await peer.edit({ action: "removeModel", modelId, expectedRevision: 1 }))
      .toMatchObject({ result: "error", message: expect.stringContaining("使用中") });
    interrupted.stop.mockResolvedValue(undefined);
  }
  const manual = autonomousChild();
  expect(await stage.retry()).toMatchObject({ displayedModelId: modelId, errorMessage: null });
  expect(interrupted.stop).toHaveBeenCalledTimes(confirmed ? 1 : 2);
  expect(manual.activate).toHaveBeenCalledOnce();
});

it.each(["quit", "replace"] as const)("discards late activation on %s without starting a timer or saving 3D", async action => {
  await writeStageExport(flat);
  const stage = await launchStage(root, "autonomousHost");
  const a = await stage.register(flat, "Portrait");
  const b = await stage.register(manifest, "Avatar", "3d");
  await stage.select(a);
  const driver = autonomousChild();
  const ready = gate();
  const activate = driver.activate.getMockImplementation()!;
  driver.activate.mockImplementationOnce(async approval => {
    await ready.promise;
    return activate(approval);
  });
  const attempt = stage.select(b);
  let supersede;
  try {
    await vi.waitFor(() => expect(driver.activate).toHaveBeenCalledOnce());
    expect((await stage.read()).status).toMatchObject({ displayedModelId: null, savedModelId: a });
    supersede = action === "quit" ? stage.quit() : stage.select(a);
    await vi.waitFor(() => expect(driver.close).toHaveBeenCalled());
  } finally {
    ready.release();
  }
  await supersede;
  expect(await attempt).toEqual({ result: "superseded" });
  await vi.advanceTimersByTimeAsync(100);
  expect(driver.sendFrame).not.toHaveBeenCalled();
  expect(children[0]!.runtime.setFrame).not.toHaveBeenCalled();
  expect(children[0]!.runtime.stop).toHaveBeenCalledOnce();
  expect((await createStageFramingStore(stage.slot).read()).selectedModelId).toBe(a);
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
