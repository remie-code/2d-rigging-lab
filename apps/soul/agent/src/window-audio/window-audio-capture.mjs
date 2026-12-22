import { resolveWindowTarget } from "../eyes/window-target.mjs";
import { startProcessLoopback } from "./process-loopback.mjs";

const RETRY_INTERVAL_MS = 1000;

/**
 * Holds the resolved watching window while audio is enabled. getState().target
 * can be passed to both existing capture functions as options.target. Callers
 * must snapshot the generation before capture and discard the image if the
 * generation changed by the time the capture promise resolves.
 *
 * setTarget(null) and stop() invalidate the generation synchronously. Every PCM
 * packet contains its generation so downstream can also invalidate queued audio.
 * A disappeared or ambiguous title is retried while the selection remains active.
 * An audio failure leaves a resolved window available to photography.
 */
export function createWindowAudioCapture({
  onPcm = () => {},
  onState = () => {},
  resolveTarget = resolveWindowTarget,
  startLoopback = startProcessLoopback,
  retryIntervalMs = RETRY_INTERVAL_MS,
} = {}) {
  let selection = null;
  let operation = null;
  let state = Object.freeze({ status: "idle", generation: 0, target: null });

  function publish(status, target, { invalidate = false, error } = {}) {
    state = Object.freeze({
      status,
      generation: state.generation + Number(invalidate),
      target,
      ...(error ? { error: Object.freeze({ ...error }) } : {}),
    });
    onState(state);
  }

  function cancel(owner) {
    if (!owner) return;
    clearTimeout(owner.retry);
    owner.controller.abort();
    owner.stop?.();
  }

  function schedule(owner) {
    if (operation !== owner) return;
    owner.retry = setTimeout(() => void resolve(owner), retryIntervalMs);
    owner.retry.unref?.();
  }

  function ended(owner, error) {
    if (operation !== owner) return;
    owner.stop = null;
    if (error.kind === "ended") {
      publish("ended", null, { invalidate: true, error });
      schedule(owner);
    } else {
      publish("failed", state.target, { invalidate: true, error });
      schedule(owner);
    }
  }

  async function resolve(owner) {
    let result;
    try {
      result = await resolveTarget(owner.title, { selection: owner.preference, signal: owner.controller.signal });
    } catch (error) {
      result = { error: { kind: "failed", message: error?.message ?? String(error) } };
    }
    if (operation !== owner) return;
    if (result.error) {
      if (state.error?.kind !== result.error.kind || state.status === "resolving") {
        publish("failed", null, { error: result.error });
      }
      schedule(owner);
      return;
    }

    const { target } = result;
    if (state.status === "failed" && state.target?.key === target.key) {
      // A failed audio interface should not restart repeatedly for the same
      // process. Keep resolving so photography can still follow a replacement.
      schedule(owner);
      return;
    }
    publish("starting", target, { invalidate: state.status !== "resolving" });
    if (operation !== owner) return;
    const generation = state.generation;
    try {
      const stop = startLoopback(target, {
        onReady() {
          if (operation === owner && state.generation === generation && state.status === "starting") {
            publish("capturing", target);
          }
        },
        onPcm(packet) {
          if (operation === owner && state.generation === generation && state.status === "capturing") {
            onPcm({ ...packet, generation, target });
          }
        },
        onEnd(error) {
          if (operation === owner && state.generation === generation) ended(owner, error);
        },
      });
      if (operation === owner && state.generation === generation) owner.stop = stop;
      else stop();
    } catch (error) {
      if (operation === owner && state.generation === generation) {
        ended(owner, { kind: "failed", message: error?.message ?? String(error) });
      }
    }
  }

  function setTarget(title, preference) {
    if (title != null && (typeof title !== "string" || !title)) {
      throw new TypeError("Expected a window title or null");
    }
    title ??= null;
    if (title === selection && operation?.preference === preference) return;
    const previous = operation;
    const owner = title === null ? null : { title, preference, controller: new AbortController(), stop: null, retry: null };
    selection = title;
    operation = owner;
    cancel(previous);
    publish(owner ? "resolving" : "idle", null, { invalidate: true });
    if (owner && operation === owner) void resolve(owner);
  }

  return {
    setTarget,
    stop: () => setTarget(null),
    getState: () => state,
  };
}
