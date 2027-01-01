import type { OutputManager } from "../../outputs/output-manager";
import type { ThreeDAttachment } from "../../runtime-export-loader/runtime-export-load-workflow";
import type { StageCharacterInput } from "../stage-character";
import { startThreeDRuntime, ThreeDRuntimeError, type ThreeDRuntime, type ThreeDView } from "./three-d-runtime";

export type StageRuntimeInput = {
  readonly outputManager?: Pick<OutputManager, "setRuntime"> &
    Partial<Pick<OutputManager, "confirmRuntimeExit">> & {
      getStatus(): Pick<ReturnType<OutputManager["getStatus"]>, "frame" | "senderName">;
    };
  readonly executable?: string;
  readonly runtimeArgs?: readonly string[];
  readonly startRuntime?: typeof startThreeDRuntime;
};

export type ThreeDBindContext = {
  readonly manifest: ThreeDAttachment["manifest"];
  readonly isCurrent: () => boolean;
  readonly fail: (error: Error) => void;
};

export type ThreeDBind = (
  runtime: ThreeDRuntime, context: ThreeDBindContext
) => (() => void) | Promise<() => void>;

type Owner = {
  runtime: ThreeDRuntime;
  current: () => boolean;
  fail: (error: Error) => void;
  interrupted: boolean;
  unbind?: () => void;
  revision: number;
};

export class StageRuntimeError extends Error {}

/** Only a lost child or input stream is eligible for the Stage's bounded recovery. */
export class StageConnectionError extends StageRuntimeError {}

export function createStageThreeD(input: StageRuntimeInput & StageCharacterInput & {
  readonly bind?: ThreeDBind;
  readonly bindBeforeOutput?: boolean;
  readonly onPreview: (visible: boolean) => void;
  readonly onInputDelay: (delayed: boolean) => void;
  readonly onName: (name: string) => void;
}) {
  const { outputManager, windowState } = input;
  let owner: Owner | null = null;
  let starting: AbortController | null = null;
  let restorePreview = false;
  let detaching: Promise<{ error: unknown } | null> | undefined;

  function sendView(view: ThreeDView) {
    const child = owner;
    if (!child?.current()) return;
    void child.runtime.setView(view, ++child.revision).catch(() => {
      if (child.current()) child.fail(new StageRuntimeError("The 3D preview could not apply the view."));
    });
  }

  function applyEdit(child: Owner, view?: ThreeDView, baseRevision?: number) {
    if (!child.current()) return;
    const revision = child.revision;
    if (view && baseRevision === revision) {
      // The shared window-state subscription records edits and sends changed views.
      windowState.updateStageViewTransform(view);
    }
    // Unity waits for a new revision even when the edit was stale or a no-op.
    if (revision === child.revision) sendView(windowState.getStageViewTransform());
  }

  async function attach(
    attachment: ThreeDAttachment, isCurrent: () => boolean, fail: (error: Error) => void
  ) {
    if (!outputManager || !input.bind || !input.executable) {
      throw new StageRuntimeError("The 3D runtime is unavailable on this Stage.");
    }
    if (starting || owner || detaching) {
      throw new StageRuntimeError("The previous 3D runtime has not been released.");
    }
    if (!isCurrent()) return;
    const stage = input.windows.stageWindow;
    if (!stage.isDestroyed() && stage.isVisible?.()) {
      restorePreview = true;
      stage.hide();
    }
    const { frame, senderName } = outputManager.getStatus();
    const { manifest, model } = attachment;
    const startup = new AbortController();
    starting = startup;
    let runtime: ThreeDRuntime;
    let failure: Error | null = null;
    let visible = true;
    let attached = false;
    let child: Owner | undefined;
    const current = () => !startup.signal.aborted && isCurrent() && (!child || (owner === child && !child.interrupted));
    function failed(error: Error) {
      if (!current() || failure) return;
      failure = error;
      // The workflow can be waiting for profile writes. Retire the input and its timer now.
      if (child) revoke(child);
      if (attached) fail(error);
    }
    function disconnected(error: Error) {
      failed(new StageConnectionError(error instanceof ThreeDRuntimeError || error instanceof StageRuntimeError
        ? error.message
        : "Lost connection to the 3D runtime. Choose Retry Selection to restart it."));
    }
    let queuedEdit: (() => void) | undefined;
    function edit(view?: ThreeDView, revision?: number) {
      if (!current() || failure) return;
      if (!attached) queuedEdit = () => edit(view, revision);
      else if (owner?.runtime === runtime) applyEdit(owner, view, revision);
    }
    try {
      runtime = await (input.startRuntime ?? startThreeDRuntime)({
        executable: input.executable,
        args: input.runtimeArgs ?? [],
        signal: startup.signal,
        configure: {
          manifestPath: manifest.manifestPath, modelId: manifest.packageId, sha256: manifest.sha256,
          frame, senderName, view: model.transform, revision: 1, previewVisible: true
        },
        onFailure: disconnected,
        onPreviewState(next) {
          visible = next;
          if (attached && !failure && current()) input.onPreview(next);
        },
        onInputTimeout: () => { if (!failure && current()) input.onInputDelay(true); },
        onInputResumed: () => { if (!failure && current()) input.onInputDelay(false); },
        onViewChanged: edit,
        onStaleView: () => edit()
      });
    } catch (error) {
      if (error instanceof ThreeDRuntimeError) throw error;
      throw new StageRuntimeError("Could not start Stage3D.exe. Check the 3D runtime installation and retry.");
    } finally {
      starting = null;
    }
    child = {
      runtime, revision: 1, fail: failed, interrupted: false, current: () => !failure && current()
    };
    owner = child;
    const live = () => {
      if (failure) throw failure;
      return current();
    };
    // Autonomous activation can reject an old child. Keep its sender off until the handshake completes.
    // Tracking keeps its existing ordering, including the saved view before binding the live inputs.
    try {
      if (!live()) return;
      if (!input.bindBeforeOutput) {
        await outputManager.setRuntime({ kind: "3d", runtime });
        if (!live()) return;
      }
      attachment.applyView();
      if (!live()) return;
      const result = input.bind(runtime, { manifest, isCurrent: child.current, fail: disconnected });
      child.unbind = typeof result === "function" ? result : await result;
      if (!live()) return;
      if (input.bindBeforeOutput) {
        await outputManager.setRuntime({ kind: "3d", runtime });
        if (!live()) return;
      }
      input.onName(manifest.modelName);
      await attachment.remember();
      if (!live()) return;
      attached = true;
      input.onPreview(visible);
      queuedEdit?.();
    } catch (error) {
      // Closing an interrupted activation can also reject bind. Preserve the original runtime failure.
      throw failure ?? error;
    } finally {
      if (!attached) revoke(child);
    }
  }

  function revoke(child: Owner) {
    if (!child.interrupted) {
      child.interrupted = true;
      child.runtime.autonomous?.close?.();
    }
    // A pending bind may have returned its disposer after an earlier interrupt.
    const unbind = child.unbind;
    delete child.unbind;
    unbind?.();
  }

  // Invalidate an in-flight sender start synchronously, before the exchange
  // queue or any profile writes can delay cancellation. Hold any rejection
  // until the same exchange can finish teardown under the exclusive lock.
  function interrupt() {
    starting?.abort();
    if (owner) revoke(owner);
    detaching = outputManager?.setRuntime(null).then(() => null, error => ({ error }));
  }

  // Called only under the workflow's exclusive lock or after it has drained.
  async function release() {
    if (!detaching) interrupt();
    const release = detaching;
    detaching = undefined;
    const child = owner;
    const failure = await release;
    if (!child) {
      if (failure) throw failure.error;
      return;
    }
    try {
      await child.runtime.stop();
    } catch {
      if (!child.runtime.exitConfirmed) {
        throw new StageRuntimeError("Could not confirm that the previous 3D runtime exited.");
      }
    }
    owner = null;
    outputManager?.confirmRuntimeExit?.(child.runtime);
    if (failure) await outputManager?.setRuntime(null);
  }

  return {
    attach, interrupt, release, sendView,
    isThreeD: () => !!owner || !!starting,
    focusThreeDPreview(): Promise<void> | null {
      const child = owner;
      if (!child?.current()) return starting || owner ? Promise.resolve() : null;
      return child.runtime.setPreview(true).then(() => {
        if (child.current()) input.onPreview(true);
      }, error => {
        if (child.current()) throw error;
      });
    },
    restoreTwoDPreview() {
      const stage = input.windows.stageWindow;
      if (restorePreview && !stage.isDestroyed()) stage.showInactive();
      restorePreview = false;
    }
  };
}
