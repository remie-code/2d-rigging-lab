import { createWindowAudioHistory } from "../../ears/window-audio-history.mjs";
import { resolveWindowTarget } from "../../eyes/window-target.mjs";
import { createWindowAudioCapture } from "../../window-audio/window-audio-capture.mjs";
import { WINDOW_AUDIO_CHANNELS, WINDOW_AUDIO_SAMPLE_RATE } from "../../window-audio/process-loopback.mjs";

const captureError = (kind, message) => ({ error: { kind, message } });

export function createVenueWindowAudio({ maxDurationMs, captureFactory = createWindowAudioCapture, resolveTarget = resolveWindowTarget, onImageTarget = () => {} } = {}) {
  const history = createWindowAudioHistory({ sampleRate: WINDOW_AUDIO_SAMPLE_RATE, channels: WINDOW_AUDIO_CHANNELS });
  let scope = null;
  let generation = 0;
  let imageRevision = 0;
  let imageTargetKey = null;
  const capture = captureFactory({
    resolveTarget,
    onState(state) {
      if (state.generation !== generation) history.reset();
      generation = state.generation;
      // A loopback failure invalidates PCM even when the exact window is
      // still present and can supply valid images.
      if (scope?.fixed && scope.live) {
        const key = state.target?.key ?? null;
        if (key !== imageTargetKey) imageRevision++;
        imageTargetKey = key;
        if (state.status !== "idle" && state.status !== "resolving") onImageTarget(state.target, state.error?.kind);
      }
    },
    onPcm(packet) {
      const state = capture.getState();
      if (scope?.live && state.status === "capturing" && packet.generation === generation &&
          packet.target?.key === state.target?.key) history.pushPcm(packet);
    }
  });

  function sync(next) {
    const sameSource = scope?.selection === next?.selection && scope?.buffer === next?.buffer && scope?.title === next?.title &&
      scope?.channel === next?.channel && scope?.connection === next?.connection && scope?.live === next?.live;
    if (sameSource && scope?.fixed === next?.fixed) return;
    if (!sameSource || next?.fixed) {
      imageRevision++;
      imageTargetKey = null;
    }
    scope = next;
    capture.stop();
    history.reset();
    const enabled = Boolean(scope?.fixed && scope.live && scope.title);
    history.configure({ enabled, maxDurationMs });
    if (enabled) capture.setTarget(scope.title, scope.selection);
  }

  function getInput(buffer, reason, refresh = () => {}) {
    if (reason) return { source: null, reason };
    if (!scope || scope.buffer !== buffer || !scope.live) return { source: null, reason: "not-available" };
    if (!scope.fixed) return { source: null, reason: "disabled" };
    const state = capture.getState();
    if (!scope.title || ["ambiguous", "notFound", "ended"].includes(state.error?.kind)) {
      return { source: null, reason: "target-missing" };
    }
    if (state.status === "failed") return { source: null, reason: "capture-failed" };
    if (!state.target) return { source: null, reason: "target-missing" };
    if (state.status !== "capturing") return { source: null, reason: "not-available" };
    const accepted = scope;
    return { source: history, isCurrent: () => {
      refresh();
      return scope === accepted && generation === state.generation;
    } };
  }

  function guardCapture(captureImpl) {
    return async (title, options) => {
      const accepted = scope;
      const state = capture.getState();
      const revision = imageRevision;
      const isCurrent = () => revision === imageRevision;
      const stale = () => captureError("aborted", "watching window changed during capture");
      let target;
      if (accepted?.fixed) {
        if (title !== accepted.title) return stale();
        if (accepted.live) target = state.target;
        else if (accepted.connection === "disconnected") {
          const resolved = await resolveTarget(title, { signal: options?.signal, selection: accepted.selection });
          if (!isCurrent()) return stale();
          target = resolved.target;
        }
        if (!target) return captureError("notFound", "watching window could not be identified");
      }
      const result = await captureImpl(title, target ? { ...options, target } : options);
      if (!isCurrent() || result.isCurrent?.() === false) return stale();
      return result.error ? result : { ...result, isCurrent: () => isCurrent() && result.isCurrent?.() !== false };
    };
  }

  const imageTarget = () => scope?.fixed && scope.live ? capture.getState().target : null;
  return { sync, getInput, guardCapture, imageTarget };
}
