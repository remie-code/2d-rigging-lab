import type {
  RuntimePlayerInputProfileStatus,
  RuntimePlayerThreeDCalibrationStatus
} from "../../../../preload/input-profile-bridge-contract";
import { ThreeDTracking, type LookForwardResult } from "./three-d-tracking";
import type { InputProfileCalibration } from "../input-profiles/input-profile-document";

/** Connect a Stage binding and its selected input profile to the existing Control IPC. */
export class ThreeDCalibrationController {
  private readonly tracking: ThreeDTracking;
  private readonly getProfile: () => Promise<RuntimePlayerInputProfileStatus>;
  private readonly getProfileEyes: (id: string) => InputProfileCalibration["eyes"] | undefined;
  private readonly publish: () => void;
  private binding = 0;
  private generation = 0;
  private pendingSelection = false;
  private lastStatus: RuntimePlayerThreeDCalibrationStatus | undefined;
  private silence: NodeJS.Timeout | undefined;
  private lastObservedMs = 0;

  constructor(options: {
    userDataPath: string;
    getProfile: () => Promise<RuntimePlayerInputProfileStatus>;
    getProfileEyes: (id: string) => InputProfileCalibration["eyes"] | undefined;
    getMotionMirror?: () => boolean;
    getTrackedStance?: () => boolean;
    publish: () => void;
  }) {
    this.tracking = new ThreeDTracking(options);
    this.getProfile = options.getProfile;
    this.getProfileEyes = options.getProfileEyes;
    this.publish = options.publish;
  }

  bind(runtime: Parameters<ThreeDTracking["bind"]>[0]): () => void {
    const unbind = this.tracking.bind(runtime);
    const binding = ++this.binding;
    this.generation++;
    this.pendingSelection = true;
    this.clearSilence();
    this.notify();
    const initial = () => binding === this.binding && this.pendingSelection;
    void this.getProfile().then(
      status => { if (initial()) return this.selectProfile(status); },
      () => { if (initial()) return this.selectProfile(null); }
    );
    return () => {
      if (binding !== this.binding) return;
      this.binding++;
      this.generation++;
      this.pendingSelection = false;
      this.clearSilence();
      unbind();
      this.notify();
    };
  }

  async selectProfile(status: RuntimePlayerInputProfileStatus | null): Promise<void> {
    const current = this.tracking.getStatus();
    if (!current.bound) return;
    const persistent = status?.profileMode === "saved" && status.storage.state === "loaded"
      && !status.temporaryDefaultsActive;
    const id = persistent ? status.activeProfileId ?? null : null;
    this.pendingSelection = false;
    if (id !== current.profileId) {
      this.generation++;
      this.clearSilence();
    }
    const loading = this.tracking.setProfile(id, id === null ? undefined : this.getProfileEyes(id));
    this.notify();
    await loading;
    this.notify();
  }

  getStatus() {
    const status = this.tracking.getStatus();
    return this.pendingSelection
      ? { ...status, profileId: null, valid: false, loading: true, message: "入力設定を読み込んでいます。" }
      : status;
  }

  getBinding(): number {
    return this.binding;
  }

  getCalibration(): RuntimePlayerThreeDCalibrationStatus | undefined {
    const status = this.getStatus();
    if (!status.bound) return undefined;
    const phase = status.loading ? "loading" : status.readFailed ? "read-failed"
      : status.calibrating ? "calibrating" : status.failed ? "failed"
      : status.valid ? "ready" : "uncalibrated";
    return {
      generation: this.generation, phase, profileId: status.profileId,
      valid: status.valid, revision: status.revision, tracking: status.tracking,
      canLookForward: status.tracking === "tracked" && !status.loading && !status.readFailed && !status.calibrating,
      message: status.message
    };
  }

  lookForward(): Promise<LookForwardResult> | null {
    if (!this.tracking.getStatus().bound) return null;
    if (this.pendingSelection) return Promise.resolve({ result: "unavailable", message: "入力設定を読み込んでいます。" });
    const generation = this.generation;
    const capture = this.tracking.lookForward();
    this.notify();
    return capture.then(result => {
      if (generation !== this.generation) return { ...result, superseded: true };
      this.notify();
      return result;
    });
  }

  reset(): void {
    this.clearSilence();
    this.tracking.reset();
    this.notify();
  }

  refreshMotionOptions(): void {
    this.tracking.refreshMotionOptions();
    this.notify();
  }

  observe(raw: string, observedMs: number): void {
    if (this.pendingSelection) return;
    const accepted = this.tracking.observe(raw, observedMs);
    if (accepted) {
      this.lastObservedMs = observedMs;
      if (!this.silence) this.checkSilence();
    }
    if (accepted || this.lastStatus?.phase === "calibrating") this.notify();
  }

  // Use the original receive time, including any time spent in the 2D parser.
  // A single timer follows the most recent accepted observation.
  private readonly checkSilence = () => {
    const age = performance.now() - this.lastObservedMs;
    if (age <= 250) {
      this.silence = setTimeout(this.checkSilence, Math.floor(250 - age) + 1);
      return;
    }
    this.silence = undefined;
    this.notify();
  };

  private clearSilence(): void {
    clearTimeout(this.silence);
    this.silence = undefined;
  }

  private notify(): void {
    const next = this.getCalibration();
    const last = this.lastStatus;
    if (!next && !last) return;
    if (next && last && next.generation === last.generation && next.phase === last.phase
      && next.revision === last.revision && next.tracking === last.tracking && next.message === last.message) return;
    this.lastStatus = next;
    this.publish();
  }
}
