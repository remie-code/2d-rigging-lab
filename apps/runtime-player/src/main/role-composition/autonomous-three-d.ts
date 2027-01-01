import { autonomousThreeDUnsupported } from "../../preload/character-bridge-contract";
import type { StageThreeDChannel } from "../stage/stage-channel";
import { StageRuntimeError, type ThreeDBindContext } from "../stage/three-d/stage-three-d";
import type { ThreeDRuntime } from "../stage/three-d/three-d-runtime";

/** One authenticated Unity session owns the timer and the live Channel binding together. */
export async function bindAutonomousThreeD(
  runtime: Pick<ThreeDRuntime, "autonomous">,
  context: ThreeDBindContext,
  channel: StageThreeDChannel | undefined
): Promise<() => void> {
  if (!context.isCurrent()) return () => {};
  const driver = runtime.autonomous;
  if (!driver) throw new StageRuntimeError(autonomousThreeDUnsupported);
  if (!channel) throw new StageRuntimeError("The autonomous input channel is unavailable.");
  let active: ReturnType<StageThreeDChannel["bind"]> | undefined;
  const capabilities = await driver.activate(channel.approval, gesture => {
    if (context.isCurrent()) active?.gestureStarted(gesture);
  });
  if (!context.isCurrent()) return () => {};
  if (capabilities.profileIssue) console.warn("Stage3D calibration unavailable:", capabilities.profileIssue);

  let frameSeq = 0;
  let closed = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  const current = () => !closed && context.isCurrent();
  const failed = () => new StageRuntimeError("Lost autonomous 3D input. Choose Retry Selection to reconnect.");
  // Events are delivered immediately, including play and cancel in the same tick.
  const binding = channel.bind(capabilities, event => {
    if (!current()) return;
    try {
      if (driver.sendEvent(event)) return;
    } catch { /* Report a local diagnostic through the Stage. */ }
    fail();
  });

  active = binding;
  function release() {
    if (closed) return;
    closed = true;
    active = undefined;
    clearInterval(timer);
    binding.release();
  }
  function fail() {
    if (!current()) return;
    release();
    context.fail(failed());
  }
  const sendFrame = () => {
    const sample = binding.sample(Date.now());
    return driver.sendFrame({ frameSeq: ++frameSeq, ...sample });
  };
  // A failed first frame must reject the attachment before it is remembered.
  try {
    if (!sendFrame()) throw failed();
  } catch {
    release();
    throw failed();
  }
  timer = setInterval(() => {
    if (!current()) return;
    try {
      if (sendFrame()) return;
    } catch { /* The timer must not throw into the main process. */ }
    fail();
  }, 1000 / 60);
  return release;
}
