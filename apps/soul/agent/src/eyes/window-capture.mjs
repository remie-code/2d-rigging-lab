import { createWindowCaptureSession } from "./window-capture-session.mjs";
import { normalizeWindowTitle } from "./window-title.mjs";
import { isWindowTarget } from "./window-target.mjs";

// One-off callers own no live venue. Use the same WGC targeting and shutdown
// rules as Cockpit, and return a detached image with its original timestamp.
export async function captureWindow(title, { target, signal, maxSide, resolveTarget, createCamera } = {}) {
  if (!normalizeWindowTitle(title)) throw new TypeError("Expected a non-blank window title");
  if (target !== undefined && (!isWindowTarget(target) || (target.title != null && target.title !== title))) {
    throw new TypeError("Invalid window target");
  }
  const session = createWindowCaptureSession({ resolveTarget, createCamera });
  const stop = () => { void session.stop(); };
  try {
    session.setSource({}, title, Boolean(target));
    if (target) session.setAudioTarget(target);
    signal?.addEventListener("abort", stop, { once: true });
    const result = await session.capture(title, { signal, maxSide, target });
    if (result.error) return result;
    const { isCurrent, ...image } = result;
    return isCurrent() ? image : { error: { kind: "aborted", message: "Window changed during capture" } };
  } finally {
    signal?.removeEventListener("abort", stop);
    await session.stop();
  }
}
