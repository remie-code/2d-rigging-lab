import { defaultStageFrame, parseStageFrame, type StageFrame } from "../../shared/stage-frame";
import { createOutputFrameSettings, OutputFrameConflict } from "./output-frame-settings";

export function createOutputFrame(input: {
  readonly slotUserDataPath: string;
  readonly closed: () => boolean;
  readonly spout2Enabled: () => boolean;
  readonly frameNeedsRecovery: () => boolean;
  readonly restartSpout2: () => Promise<void>;
  readonly publish: (frame: StageFrame) => void;
  readonly notify: () => void;
}) {
  const settings = createOutputFrameSettings(input.slotUserDataPath);
  let frame = defaultStageFrame;
  let candidate: StageFrame | undefined;
  let frameError: string | null = null;
  let reloadRequired = false;

  function report(message: string | null) {
    frameError = message;
    input.notify();
  }

  function protect(message: string) {
    reloadRequired = true;
    report(message + "「Reload Frame」で設定を再読込するまで変更できません。");
  }

  async function reload() {
    reloadRequired = true;
    let next;
    try {
      next = await settings.load();
    } catch {
      protect("配信枠の設定を読み込めませんでした。outputs/frame.json を確認してください。");
      return;
    }
    await apply(next, false);
  }

  async function apply(next: StageFrame, save: boolean) {
    if (!input.frameNeedsRecovery() &&
        frame.logicalWidth === next.logicalWidth && frame.pixelWidth === next.pixelWidth &&
        frame.pixelHeight === next.pixelHeight) {
      reloadRequired = false;
      report(null);
      return;
    }

    // Browser and the local 2D preview stay on the committed frame while
    // the sender (and, for 3D, the runtime viewport) try the proposed size.
    let starting = false;
    try {
      if (save) await settings.assertUnchanged();
      // Drain accepted edits on quit when no sender is needed. Do not
      // launch a sender during shutdown or persist an unverified size.
      if (input.closed() && input.spout2Enabled()) return;
      candidate = next;
      starting = true;
      await input.restartSpout2();
      starting = false;
      if (save) await settings.save(next);
    } catch (error) {
      const restart = candidate !== undefined;
      candidate = undefined;
      let recoveryError = "";
      if (restart && !input.closed()) {
        try {
          await input.restartSpout2();
        } catch {
          recoveryError = "以前の配信枠での復旧にも失敗しました。";
        }
      }
      if (error instanceof OutputFrameConflict) {
        protect(error.message + recoveryError);
        return;
      }
      const reason = starting
        ? "配信枠を適用できませんでした。" + (error instanceof Error ? error.message : String(error))
        : "配信枠の設定を保存できませんでした。";
      if (!save || input.frameNeedsRecovery()) return protect(reason + recoveryError);
      report(reason + recoveryError + "変更するには「Apply Frame」で配信枠をもう一度適用してください。");
      return;
    }
    candidate = undefined;
    frame = next;
    reloadRequired = false;
    report(null);
    if (!input.closed()) input.publish(frame);
  }

  return {
    getFrame: () => frame,
    getSpout2Frame: () => candidate ?? frame,
    getError: () => frameError,
    reload,
    async set(value: unknown) {
      if (reloadRequired) {
        report(frameError);
        return;
      }
      const next = parseStageFrame(value);
      if (next) return apply(next, true);
      report("配信枠の幅、出力画素数または縦横比が正しくありません。");
    }
  };
}
