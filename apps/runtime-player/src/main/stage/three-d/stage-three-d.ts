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

type Owner = {
  runtime: ThreeDRuntime;
  current: () => boolean;
  fail: (error: Error) => void;
  unbind?: () => void;
  revision: number;
};

export class StageRuntimeError extends Error {}

export function createStageThreeD(input: StageRuntimeInput & StageCharacterInput & {
  readonly bind?: (runtime: ThreeDRuntime) => () => void;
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
    let queuedEdit: (() => void) | undefined;
    function edit(view?: ThreeDView, revision?: number) {
      if (!isCurrent() || failure) return;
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
        onFailure(error) {
          failure = error;
          if (attached && isCurrent()) {
            fail(error instanceof ThreeDRuntimeError || error instanceof StageRuntimeError
              ? error
              : new StageRuntimeError("Lost connection to the 3D runtime. Choose Retry Selection to restart it."));
          }
        },
        onPreviewState(next) {
          visible = next;
          if (attached && !failure && isCurrent()) input.onPreview(next);
        },
        onInputTimeout: () => { if (!failure && isCurrent()) input.onInputDelay(true); },
        onInputResumed: () => { if (!failure && isCurrent()) input.onInputDelay(false); },
        onViewChanged: edit,
        onStaleView: () => edit()
      });
    } catch (error) {
      if (error instanceof ThreeDRuntimeError) throw error;
      throw new StageRuntimeError("Could not start Stage3D.exe. Check the 3D runtime installation and retry.");
    } finally {
      starting = null;
    }
    const child: Owner = {
      runtime, revision: 1, fail, current: () => owner === child && !failure && isCurrent()
    };
    owner = child;
    if (!isCurrent()) return;
    if (failure) throw failure;
    await outputManager.setRuntime({ kind: "3d", runtime });
    if (!isCurrent()) return;
    if (failure) throw failure;
    attachment.applyView();
    child.unbind = input.bind(runtime);
    input.onName(manifest.modelName);
    attached = true;
    const saving = attachment.remember();
    input.onPreview(visible);
    queuedEdit?.();
    await saving;
  }

  // Invalidate an in-flight sender start synchronously, before the exchange
  // queue or any profile writes can delay cancellation. Hold any rejection
  // until the same exchange can finish teardown under the exclusive lock.
  function interrupt() {
    starting?.abort();
    if (owner?.unbind) {
      owner.unbind();
      delete owner.unbind;
    }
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
      });
    },
    restoreTwoDPreview() {
      const stage = input.windows.stageWindow;
      if (restorePreview && !stage.isDestroyed()) stage.showInactive();
      restorePreview = false;
    }
  };
}
