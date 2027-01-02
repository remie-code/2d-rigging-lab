import type { ThreeDInputSample, ThreeDRuntime } from "../../../stage/three-d/three-d-runtime";
import type { InputProfileCalibration } from "../input-profiles/input-profile-document";
import { CalibrationStore } from "./calibration-store";
import { FrontCalibration, zeroPose } from "./front-calibration";
import { parseObservation, type Observation, type Pose } from "./observation";

type Destination = Pick<ThreeDRuntime, "sendInput" | "discardPendingInput" | "hand">;
export type LookForwardResult = { result: "ok" | "unavailable"; message: string; superseded?: true };
type Attempt = {
  capture: FrontCalibration;
  deadline: number;
  lastMs: number;
  timer?: NodeJS.Timeout;
  saving: boolean;
  finish: (result: LookForwardResult) => void;
};

const prompt = "3Dの正面合わせを行ってください。";
const readError = "3Dの正面設定を読み込めません。保存ファイルを確認してください。";

function blinkCalibration(eyes?: InputProfileCalibration["eyes"]) {
  // Same side and minimum measurable span as 2D readRangeActivation. Keep
  // the opposite side usable if one eye never moved during calibration.
  const range = (min = 0, max = 1) =>
    min >= 0 && max <= 1 && max - min >= 0.0001 ? [min, max] as const : [0, 1] as const;
  const [leftMin, leftMax] = range(eyes?.blinkLeftMin, eyes?.blinkLeftMax);
  const [rightMin, rightMax] = range(eyes?.blinkRightMin, eyes?.blinkRightMax);
  return { leftMin, leftMax, rightMin, rightMax };
}

/** One per tracking host. Transport lifetime and UDP lifetime are independent. */
export class ThreeDTracking {
  private readonly userDataPath: string;
  private readonly nowMs: () => number;
  private readonly getTrackedStance: () => boolean;
  private readonly getMotionMirror: () => boolean;
  private binding: { runtime: Destination } | null = null;
  private sampleSeq = 0;
  private lastReceived: ThreeDInputSample | null = null;
  private blink = blinkCalibration();
  private calibration: ThreeDInputSample["calibration"] = { ...zeroPose(), revision: 0, valid: false };
  private attempt: Attempt | null = null;
  private profileId: string | null = null;
  private store: CalibrationStore | null = null;
  private loading: Promise<void> | null = null;
  private readFailed = false;
  private failed = false;
  private message = prompt;

  constructor(options: {
    userDataPath: string; nowMs?: () => number; getMotionMirror?: () => boolean; getTrackedStance?: () => boolean
  }) {
    this.userDataPath = options.userDataPath;
    this.nowMs = options.nowMs ?? (() => performance.now());
    this.getTrackedStance = options.getTrackedStance ?? (() => true);
    this.getMotionMirror = options.getMotionMirror ?? (() => false);
  }

  getStatus() {
    const last = this.lastReceived;
    const tracking: "offline" | "tracked" | "untracked" = !last || this.nowMs() - last.observedMs > 250
      ? "offline" : last.tracked ? "tracked" : "untracked";
    return {
      bound: this.binding !== null,
      profileId: this.profileId,
      loading: this.loading !== null,
      valid: this.calibration.valid,
      revision: this.calibration.revision,
      calibrating: this.attempt !== null,
      readFailed: this.readFailed,
      failed: this.failed,
      message: this.message,
      tracking
    };
  }

  async setProfile(profileId: string | null, eyes?: InputProfileCalibration["eyes"]): Promise<void> {
    this.blink = blinkCalibration(eyes);
    if (profileId === this.profileId) {
      await this.loading;
      return;
    }
    this.reset();
    this.profileId = profileId;
    this.calibration = { ...zeroPose(), revision: this.calibration.revision + 1, valid: false };
    this.message = prompt;
    this.readFailed = false;
    this.failed = false;
    this.store = profileId === null ? null : new CalibrationStore(this.userDataPath, profileId);
    this.loading = this.store && this.restore(this.store);
    await this.loading;
  }

  private async restore(store: CalibrationStore): Promise<void> {
    this.message = "3Dの正面設定を読み込んでいます。";
    try {
      const pose = await store.read();
      if (this.store !== store) return;
      if (pose) this.install(pose);
      else this.message = prompt;
    } catch {
      if (this.store !== store) return;
      this.readFailed = true;
      this.message = readError;
    } finally {
      if (this.store === store) this.loading = null;
    }
  }

  bind(runtime: Destination): () => void {
    this.reset();
    if (this.failed && !this.readFailed) {
      this.failed = false;
      this.message = this.calibration.valid ? "3Dの正面設定を適用しました。" : prompt;
    }
    const binding = { runtime };
    this.binding = binding;
    return () => {
      if (this.binding !== binding) return;
      this.reset();
      this.binding = null;
    };
  }

  reset(): void {
    this.cancel("3Dの正面合わせを中止しました。");
    this.lastReceived = null;
    this.binding?.runtime.discardPendingInput();
  }

  observe(rawFrame: string, observedMs = this.nowMs()): boolean {
    if (!this.binding) return false;
    const sample = parseObservation(rawFrame);
    if (this.attempt && !this.attempt.saving) this.capture(this.attempt, sample, observedMs);
    if (!sample) return false;
    this.send(sample, observedMs);
    return true;
  }

  refreshMotionOptions(): void {
    const last = this.lastReceived;
    if (!last || (last.motionMirror === this.getMotionMirror() && last.trackedStance === this.getTrackedStance())) return;
    this.binding?.runtime.discardPendingInput();
    // Re-issue only a fresh observation, without counting it again towards calibration
    // or making a disconnected device appear live. Unity uses the same 100 ms limit.
    if (this.nowMs() - last.observedMs <= 100 && last.calibration === this.calibration) {
      this.send(last, last.observedMs);
    }
  }

  private send(sample: Observation, observedMs: number): void {
    if (!this.binding) return;
    this.lastReceived = {
      ...sample, observedMs, sampleSeq: ++this.sampleSeq, calibration: this.calibration,
      blinkCalibration: this.blink,
      motionMirror: this.getMotionMirror(), trackedStance: this.getTrackedStance()
    };
    try {
      this.binding.runtime.sendInput(this.lastReceived);
    } catch {
      // A closing child can lose its socket before Stage receives the failure
      // notification. Keep the shared UDP receiver and 2D diagnostics running.
      this.message = "3Dランタイムへの入力送信に失敗しました。";
      this.failed = true;
      this.cancel(this.message);
    }
  }

  async lookForward(): Promise<LookForwardResult> {
    if (!this.binding || this.attempt || this.loading || this.readFailed) {
      return { result: "unavailable", message: this.readFailed ? readError : "現在は3Dの正面合わせを開始できません。" };
    }
    this.message = "正面を向いて、しばらく静止してください。";
    this.failed = false;
    const start = this.nowMs();
    return new Promise(finish => {
      this.attempt = {
        capture: new FrontCalibration(), deadline: start + 2000, lastMs: start, saving: false, finish
      };
      this.watch(this.attempt);
    });
  }

  private watch(attempt: Attempt): void {
    clearTimeout(attempt.timer);
    attempt.timer = setTimeout(() => {
      if (this.attempt === attempt && !attempt.saving) this.cancel("3Dの正面合わせが時間切れになりました。");
    }, Math.min(151, Math.ceil(attempt.deadline - attempt.lastMs)));
  }

  private capture(attempt: Attempt, sample: Observation | null, now: number): void {
    if (!sample || now >= attempt.deadline || now - attempt.lastMs > 150) {
      this.cancel("入力が途切れたため、3Dの正面合わせを中止しました。");
      return;
    }
    const pose = attempt.capture.add(sample, now);
    if (pose === "failed") {
      this.cancel("正面を向いて静止し、もう一度お試しください。");
    } else if (pose === "waiting") {
      attempt.lastMs = now;
      this.watch(attempt);
    } else {
      clearTimeout(attempt.timer);
      attempt.saving = true;
      const commit = () => {
        this.install(pose);
        this.attempt = null;
        attempt.finish({ result: "ok", message: this.message });
      };
      if (!this.store) commit();
      else void this.store.save(pose, () => this.attempt === attempt, commit).catch(() => {
        if (this.attempt === attempt) this.cancel("3Dの正面設定を保存できませんでした。");
      });
    }
  }

  private install(pose: Pose): void {
    this.failed = false;
    this.binding?.runtime.discardPendingInput();
    this.calibration = { ...pose, revision: this.calibration.revision + 1, valid: true };
    this.message = this.profileId === null ? "このセッションの3D正面合わせが完了しました。" : "3Dの正面設定を適用しました。";
  }

  private cancel(message: string): void {
    if (!this.attempt) return;
    clearTimeout(this.attempt.timer);
    this.message = message;
    this.failed = true;
    this.attempt.finish({ result: "unavailable", message });
    this.attempt = null;
  }
}
