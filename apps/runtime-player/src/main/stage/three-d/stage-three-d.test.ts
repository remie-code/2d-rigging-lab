import { expect, it, vi } from "vitest";
import { defaultStageFrame } from "../../../shared/stage-frame";
import type { ThreeDAttachment } from "../../runtime-export-loader/runtime-export-load-workflow";
import type { StageCharacterInput } from "../stage-character";
import { createStageThreeD, StageConnectionError, StageRuntimeError, type ThreeDBind } from "./stage-three-d";
import type { ThreeDRuntime, ThreeDRuntimeOptions } from "./three-d-runtime";

function fixture(bindBeforeOutput = true) {
  const manifest = {
    manifestPath: "test", directoryPath: "model", packageId: "test", modelName: "Avatar", sha256: "a".repeat(64)
  };
  const attachment = {
    manifest, applyView: vi.fn(), remember: vi.fn(async () => {}),
    model: {
      kind: "3d", modelId: "registered", directoryPath: "model", packageId: "test",
      transform: { coordinateSpace: "stage-frame-center-v2", zoomScale: 1, pan: { x: 0, y: 0 } }
    }
  } satisfies ThreeDAttachment;
  const close = vi.fn(), unbind = vi.fn(), fail = vi.fn(), onName = vi.fn();
  const bind = vi.fn<ThreeDBind>().mockReturnValue(unbind);
  const setRuntime = vi.fn(async (_next: unknown) => {});
  const stop = vi.fn(async () => {});
  const confirmRuntimeExit = vi.fn(), onPreview = vi.fn(), onInputDelay = vi.fn();
  const setPreview = vi.fn(async () => {}), setView = vi.fn(async () => {});
  const startRuntime = vi.fn(async (_options: ThreeDRuntimeOptions) =>
    ({ autonomous: { close }, stop, setPreview, setView } as unknown as ThreeDRuntime));
  const stage = createStageThreeD({
    ...({ windows: { stageWindow: { isDestroyed: () => true } } } as unknown as StageCharacterInput),
    executable: "test", bindBeforeOutput, bind,
    startRuntime,
    outputManager: { getStatus: () => ({ frame: defaultStageFrame, senderName: "test" }), setRuntime, confirmRuntimeExit },
    onName, onInputDelay, onPreview
  });
  const attach = () => stage.attach(attachment, () => true, fail);
  return {
    stage, attach, attachment, setRuntime, bind, close, unbind, stop, fail, onName,
    startRuntime, confirmRuntimeExit, onPreview, onInputDelay, setPreview, setView
  };
}

it.each(["binding", "output", "saving"])("throws a lost connection during %s without scheduling live recovery", async phase => {
  const f = fixture();
  const disconnect = () => f.startRuntime.mock.calls[0]![0].onFailure!(new Error("private IPC details"));
  if (phase === "binding") f.bind.mockImplementationOnce(async () => {
    disconnect();
    throw new Error("activation cancelled");
  });
  if (phase === "output") f.setRuntime.mockImplementationOnce(async () => disconnect());
  if (phase === "saving") f.attachment.remember.mockImplementationOnce(async () => disconnect());
  await expect(f.attach()).rejects.toThrow(StageConnectionError);
  expect(f.fail).not.toHaveBeenCalled();
  expect(f.onPreview).not.toHaveBeenCalled();
  expect(f.close).toHaveBeenCalledOnce();
  await f.stage.release();
  expect(f.unbind).toHaveBeenCalledTimes(phase === "binding" ? 0 : 1);
});

it.each(["child", "input"])("revokes %s loss synchronously and ignores late old-child notices after recovery", async source => {
  const f = fixture();
  await f.attach();
  const previous = f.startRuntime.mock.calls[0]![0];
  const context = f.bind.mock.calls[0]![1];
  let reject!: (error: Error) => void;
  f.setPreview.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
  const preview = f.stage.focusThreeDPreview();
  if (source === "child") previous.onFailure!(new Error("private IPC details"));
  else context.fail(new StageRuntimeError("Lost autonomous 3D input."));
  expect(f.unbind).toHaveBeenCalledBefore(f.fail);
  expect(f.fail).toHaveBeenCalledExactlyOnceWith(expect.any(StageConnectionError));
  expect(f.fail.mock.calls[0]![0].message).not.toContain("private");
  expect(context.isCurrent()).toBe(false);
  await f.stage.release();
  expect(f.stop).toHaveBeenCalledBefore(f.confirmRuntimeExit);
  await f.attach();
  reject(new Error("old session closed"));
  await expect(preview).resolves.toBeUndefined();
  previous.onPreviewState!(false);
  previous.onInputTimeout!();
  previous.onInputResumed!();
  previous.onViewChanged!(previous.configure.view, 1);
  previous.onStaleView!();
  previous.onFailure!(new Error("late failure"));
  context.fail(new Error("late input"));
  expect(f.bind.mock.calls[1]![1].isCurrent()).toBe(true);
  expect(f.setRuntime.mock.calls.map(([next]) => !!next)).toEqual([true, false, true]);
  expect(f.onPreview.mock.calls).toEqual([[true], [true]]);
  expect(f.onInputDelay).not.toHaveBeenCalled();
  expect(f.setView).not.toHaveBeenCalled();
  expect(f.fail).toHaveBeenCalledOnce();
  expect(f.unbind).toHaveBeenCalledOnce();
  await f.stage.release();
});

it("blocks a second launch until the failed sender exits and the output has been detached", async () => {
  const f = fixture();
  await f.attach();
  const runtime = f.bind.mock.calls[0]![0];
  f.setRuntime.mockRejectedValueOnce(new Error("sender unavailable"));
  f.stop.mockRejectedValueOnce(new Error("still alive"));
  await expect(f.stage.release()).rejects.toThrow(/confirm/);
  expect(f.confirmRuntimeExit).not.toHaveBeenCalled();
  await expect(f.attach()).rejects.toThrow(/not been released/);
  expect(f.startRuntime).toHaveBeenCalledOnce();
  f.setRuntime.mockRejectedValueOnce(new Error("sender unavailable"));
  f.stop.mockRejectedValueOnce(new Error("abnormal exit"));
  Object.assign(runtime, { exitConfirmed: true });
  await f.stage.release();
  expect(f.confirmRuntimeExit).toHaveBeenCalledExactlyOnceWith(runtime);
  expect(f.setRuntime.mock.calls.map(([next]) => !!next)).toEqual([true, false, false, false]);
  expect(f.unbind).toHaveBeenCalledOnce();
  await f.attach();
  expect(f.startRuntime).toHaveBeenCalledTimes(2);
  await f.stage.release();
});

it.each([true, false])("orders the input and output according to bindBeforeOutput=%s", async autonomous => {
  const f = fixture(autonomous);
  await f.attach();
  if (autonomous) expect(f.bind).toHaveBeenCalledBefore(f.setRuntime);
  else expect(f.setRuntime).toHaveBeenCalledBefore(f.bind);
  const context = f.bind.mock.calls[0]![1];
  expect(context.manifest).toBe(f.attachment.manifest);
  expect(context.isCurrent()).toBe(true);
  f.stage.interrupt();
  expect(context.isCurrent()).toBe(false);
  context.fail(new Error("late old child failure"));
  await f.stage.release();
  expect(f.fail).not.toHaveBeenCalled();
  expect(f.unbind).toHaveBeenCalledBefore(f.stop);
  expect(f.close).toHaveBeenCalledOnce();
});

it("keeps the sender off when the autonomous child is unsupported or activation fails", async () => {
  const f = fixture();
  f.bind.mockRejectedValueOnce(new Error("unsupported"));
  await expect(f.attach()).rejects.toThrow("unsupported");
  expect(f.setRuntime).not.toHaveBeenCalled();
  expect(f.attachment.remember).not.toHaveBeenCalled();
  await f.stage.release();
  expect(f.close).toHaveBeenCalledOnce();
});

it("disposes a late bind result even if ownership changes during the await", async () => {
  const f = fixture();
  f.bind.mockImplementationOnce(async (_, context) => {
    expect(context.isCurrent()).toBe(true);
    f.stage.interrupt();
    return f.unbind;
  });
  await f.attach();
  expect(f.setRuntime).toHaveBeenCalledExactlyOnceWith(null);
  expect(f.onName).not.toHaveBeenCalled();
  expect(f.attachment.remember).not.toHaveBeenCalled();
  await f.stage.release();
  expect(f.unbind).toHaveBeenCalledOnce();
});

it.each(["rejected", "interrupted"])("revokes the bound input when output startup is %s", async mode => {
  const f = fixture();
  f.setRuntime.mockImplementationOnce(async () => {
    if (mode === "rejected") throw new Error("sender unavailable");
    f.stage.interrupt();
  });
  if (mode === "rejected") await expect(f.attach()).rejects.toThrow("sender unavailable");
  else await f.attach();
  expect(f.unbind).toHaveBeenCalledOnce();
  expect(f.onName).not.toHaveBeenCalled();
  expect(f.attachment.remember).not.toHaveBeenCalled();
  await f.stage.release();
  expect(f.unbind).toHaveBeenCalledOnce();
  expect(f.close).toHaveBeenCalledOnce();
});
