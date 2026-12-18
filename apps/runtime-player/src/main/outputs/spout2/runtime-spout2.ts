import { parseStageFrame, type StageFrame } from "../../../shared/stage-frame";
import type { Spout2OutputEndpoint } from "../output-endpoint";
import type { OutputRuntime } from "../output-manager";
import { inspectLiveSpout2Sender, inspectSpout2Sender, type LiveSpout2Inspection } from "./spout2-inspect";

type UnityOutput = Extract<OutputRuntime, { kind: "3d" }>["runtime"];

interface RuntimeSpout2 extends Spout2OutputEndpoint {
  /** Called by Stage only after observing this child's process exit. */
  confirmRuntimeExit(runtime: UnityOutput): void;
}

interface UnitySession {
  kind: "3d";
  runtime: UnityOutput;
  helperPath: string;
  starting?: Promise<void>;
  inspection?: LiveSpout2Inspection;
  inspectionError?: string;
  verified: boolean;
  cancelled: boolean;
  state: "pending" | "enabled" | "released";
}

/** Pin the owner across changes of selection, failed cleanup and retries. */
export function createRuntimeSpout2(input: {
  readonly spout2: Spout2OutputEndpoint;
  readonly helperPath?: string;
  readonly getRuntime: () => OutputRuntime | null;
  readonly getFrame: () => StageFrame;
}): RuntimeSpout2 {
  const { senderName } = input.spout2;
  const exited = new WeakSet<UnityOutput>();
  let owner: { kind: "2d"; checking?: Promise<void> } | UnitySession | undefined;
  let stopping: Promise<void> | undefined;
  let unresolved: { helperPath: string; reason: string } | undefined;

  async function checkAvailable(helperPath: string) {
    try {
      const before = await inspectSpout2Sender(helperPath, senderName);
      if (before.state !== "absent" || before.name !== senderName) {
        throw new Error("Spout2 sender name already in use");
      }
      unresolved = undefined;
    } catch (error) {
      if (!unresolved) throw error;
      throw new Error(`以前の3D送信名「${senderName}」の解放を確認できません。\n` +
        `${unresolved.reason}\n${errorText(error)}\n同名の送信を確認し「Retry Spout2」で再試行してください。`);
    }
  }

  function requireCurrent(session: UnitySession) {
    const current = input.getRuntime();
    if (session.cancelled || exited.has(session.runtime) ||
        current?.kind !== "3d" || current.runtime !== session.runtime) {
      throw new Error("Spout2 startup cancelled");
    }
  }

  async function enable(session: UnitySession, onError: (message: string) => void) {
    const frame = parseStageFrame(input.getFrame());
    if (!frame) throw new Error("Invalid Spout2 stage frame");
    requireCurrent(session);
    await checkAvailable(session.helperPath);
    requireCurrent(session);
    // RuntimeSession verifies the reply's name and size, releasing on refusal.
    // A refused grant never transfers ownership of a competitor's registration.
    await session.runtime.setOutput(true);
    session.state = "enabled";
    requireCurrent(session);
    session.inspection = inspectLiveSpout2Sender(session.helperPath, senderName, message => {
      session.inspectionError = message;
      if (session.verified && !session.cancelled && owner === session) onError(message);
    });
    const actual = await session.inspection.ready;
    requireCurrent(session);
    if (session.inspectionError) throw new Error(session.inspectionError);
    if (actual.state !== "present" || actual.name !== senderName ||
        actual.width !== frame.pixelWidth || actual.height !== frame.pixelHeight ||
        actual.dxgiFormat !== 28) {
      throw new Error("Spout2 shared texture name, size or format mismatch");
    }
    session.verified = true;
  }

  async function release(session: UnitySession) {
    // An ON already in flight can still succeed after cancellation. Its
    // rejection belongs to start(), but its eventual grant belongs to stop().
    if (session.state === "pending") await session.starting?.catch(() => {});
    if (session.state === "pending") return;
    if (session.state === "enabled" && !exited.has(session.runtime)) {
      try {
        await session.runtime.setOutput(false);
        session.state = "released";
      } catch (error) {
        if (!exited.has(session.runtime)) throw error;
      }
    }
    // Recovery is permitted only through the same helper that verified the
    // live texture. Never reconstruct authority from a later lookup by name.
    const recover = session.state === "enabled" && exited.has(session.runtime) &&
      session.verified && !session.inspectionError;
    session.state = "released";
    const inspection = session.inspection;
    delete session.inspection;
    try {
      if (inspection) await inspection.close(recover);
      const after = await inspectSpout2Sender(session.helperPath, senderName);
      if (after.state !== "absent" || after.name !== senderName) {
        throw new Error("Spout2 sender still present");
      }
    } catch (error) {
      if (!exited.has(session.runtime)) throw error;
      // An exited runtime cannot resume sending. Allow local rendering but
      // require a fresh absence check before granting either sender the name.
      unresolved = { helperPath: session.helperPath, reason: errorText(error) };
    }
  }

  return {
    senderName,
    confirmRuntimeExit(runtime) { exited.add(runtime); },
    async start(connect, onError) {
      if (owner || stopping) throw new Error("Spout2 is already active");
      const selected = input.getRuntime();
      if (!selected) throw new Error("No runtime selected for Spout2");
      if (selected.kind === "2d") {
        if (unresolved) {
          const pending = { kind: "2d" as const, checking: checkAvailable(unresolved.helperPath) };
          owner = pending;
          await pending.checking;
          if (stopping || owner !== pending) throw new Error("Spout2 startup cancelled");
        }
        owner = { kind: "2d" };
        return input.spout2.start(connect, onError);
      }
      if (!input.helperPath) throw new Error("Missing Spout2 inspection helper");
      const session: UnitySession = {
        kind: "3d", runtime: selected.runtime, helperPath: input.helperPath,
        cancelled: false, verified: false, state: "pending"
      };
      owner = session;
      session.starting = enable(session, onError);
      return session.starting;
    },
    stop() {
      if (stopping) return stopping;
      if (!owner) return Promise.resolve();
      const previous = owner;
      if (previous.kind === "3d") previous.cancelled = true;
      stopping = Promise.resolve().then(async () => {
        if (previous.kind === "3d") await release(previous);
        else if (previous.checking) await previous.checking.catch(() => {});
        else await input.spout2.stop();
        owner = undefined;
      }).finally(() => { stopping = undefined; });
      return stopping;
    }
  };
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
