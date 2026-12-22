import { createWindowCaptureSession } from "../../eyes/window-capture-session.mjs";
import { createVisionHistory } from "../../eyes/vision-history.mjs";
import { createVenueWindowAudio } from "./window-audio.mjs";

// Share one live WGC session across speech, history and OCR. The server supplies a
// fresh venueKey for each connection and keeps the audio scope in sync before this.
export function createVenueWindowCapture({ cameraOptions, historyOptions, audioOptions } = {}) {
  let notify = null;
  let disconnected = null;
  let manual = null;
  const live = createWindowCaptureSession({ ...cameraOptions, onState: () => notify?.() });
  const windowAudio = createVenueWindowAudio({ ...audioOptions, onImageTarget: live.setAudioTarget });
  const captureLive = windowAudio.guardCapture(live.capture);

  async function capture(title, options) {
    const owner = disconnected;
    if (!owner) return captureLive(title, options);
    // A disconnected Discord Fire can still ask for one picture, but there is
    // no live audio pin, no history and no reason to keep a helper after Fire.
    const camera = createWindowCaptureSession(cameraOptions);
    manual = camera;
    const isCurrent = () => owner === disconnected && !options.signal?.aborted;
    const stale = { error: { kind: "aborted", message: "Discord connection changed" } };
    try {
      await live.stop();
      if (!isCurrent()) return stale;
      camera.setSource(owner.key, title);
      const result = await camera.capture(title, options);
      if (!isCurrent() || result.isCurrent?.() === false) return stale;
      return result.error ? result : { ...result, isCurrent };
    } finally {
      await camera.stop();
      if (manual === camera) manual = null;
    }
  }

  const history = createVisionHistory({ ...historyOptions, captureImpl: capture });

  function setSource(key, title, settings, fixed) {
    if (disconnected && (disconnected.key !== key || disconnected.title !== title)) {
      disconnected = null;
      void manual?.stop();
    }
    if (key.connection === "disconnected") {
      disconnected ??= { key, title };
      void live.stop();
    } else {
      live.setSource(key, title, fixed);
      const target = windowAudio.imageTarget();
      if (fixed && target) live.setAudioTarget(target);
    }
    history.setSource(key, title, settings, fixed);
  }

  async function stop() {
    disconnected = null;
    history.stop();
    await Promise.all([manual?.stop(), live.stop()]);
  }

  return {
    visionHistory: { setSource, stop, capture: history.capture },
    windowAudio,
    captureForOcr: captureLive,
    captureForObservation(title, { signal } = {}) {
      if (disconnected) return Promise.resolve({ error: { kind: "notFound", message: "No live connection" } });
      return captureLive(title, { observe: true, background: true, signal });
    },
    status: live.status,
    onChange(listener) { notify = listener; }
  };
}
