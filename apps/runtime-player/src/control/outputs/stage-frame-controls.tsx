import { ArrowRight } from "lucide-react";
import type { RuntimePlayerOutputStatus } from "../../preload/output-bridge-contract";
import { defaultStageFrame, parseStageFrame, type StageFrame } from "../../shared/stage-frame";
import { PlayerButton } from "../control-window-components";

const baseWidth = defaultStageFrame.logicalWidth;
const logicalHeight = defaultStageFrame.logicalHeight;
const widths = [...Array.from({ length: 16 }, (_, i) => baseWidth + 180 * i), 3840];
const scales = new Map([[1920, "等倍"], [1440, "3/4"], [1280, "2/3"], [960, "1/2"]]);

// Vary one axis of the settings at a time. Never round a fractional output width.
export function frameForOutput(logicalWidth: number, pixelHeight: number): StageFrame | null {
  return parseStageFrame({
    logicalWidth, logicalHeight, pixelWidth: logicalWidth * pixelHeight / logicalHeight, pixelHeight
  });
}

function outputSize(frame: StageFrame) {
  return `${frame.pixelWidth} × ${frame.pixelHeight} px`;
}

export function sameFrame(a: StageFrame, b: StageFrame) {
  return a.logicalWidth === b.logicalWidth && a.pixelHeight === b.pixelHeight;
}

export function StageFrameControls({ status, draft, busy, failed, onEdit, onApply, onReload }: {
  readonly status: RuntimePlayerOutputStatus;
  readonly draft: StageFrame | null;
  readonly busy: boolean;
  readonly failed: boolean;
  readonly onEdit: (next: StageFrame | null) => void;
  readonly onApply: () => void;
  readonly onReload: () => void;
}) {
  const restoring = status.browser.state === "restoring" || status.spout2.state === "restoring";
  const locked = restoring || busy;
  const frame = draft ?? status.frame;
  const dirty = !sameFrame(frame, status.frame);
  // A restored frame can be valid without matching a preset.
  const widthOptions = [...new Set([...widths, status.frame.logicalWidth, frame.logicalWidth])].sort((a, b) => a - b);
  const heights = [...new Set([...scales.keys(), status.frame.pixelHeight, frame.pixelHeight])].sort((a, b) => b - a);
  function select(width: number, height: number) {
    const next = frameForOutput(width, height);
    if (next) onEdit(next);
  }

  const issue = status.frameError?.replaceAll("Reload Frame", "配信枠を再読込").replaceAll("Apply Frame", "配信枠を適用");
  return <section className="settings-section stage-frame-fields">
    <h2>配信枠 <small>ステージ共通</small></h2>
    <fieldset disabled={locked}>
      <label className="settings-row">
        左右の余白
        <select aria-label="左右の余白" value={frame.logicalWidth}
          onChange={event => select(Number(event.target.value), frame.pixelHeight)}>
          {widthOptions.map(width => (
            <option key={width} value={width} disabled={!frameForOutput(width, frame.pixelHeight)}>
              片側 {(width - baseWidth) / 2} px
            </option>
          ))}
        </select>
      </label>
      <label className="settings-row">
        出力解像度
        <select aria-label="出力解像度" value={frame.pixelHeight}
          onChange={event => select(frame.logicalWidth, Number(event.target.value))}>
          {heights.map(height => {
            const option = frameForOutput(frame.logicalWidth, height);
            return <option key={height} value={height} disabled={!option}>
              {scales.get(height) ?? "カスタム"}　{option ? outputSize(option) : "選択不可"}
            </option>;
          })}
        </select>
      </label>
    </fieldset>
    <div className="frame-preview-sizes" aria-live="polite">
      <span>描画範囲　<strong>{frame.logicalWidth} × {logicalHeight}</strong></span>
      <ArrowRight aria-hidden="true" size={22}/>
      <span>出力　<strong>{frame.pixelWidth} × {frame.pixelHeight}</strong></span>
    </div>
    {widths.some(width => !frameForOutput(width, frame.pixelHeight)) &&
      <p className="settings-note">等倍にすると、すべての余白を選べます。</p>}
    {(issue || failed) && <p role="alert" className="integration-warning">
      {issue} {failed && "配信枠を確認できませんでした。"} 再読込しても編集中の値は残ります。
    </p>}
    <div className="frame-apply">
      {dirty && <span className="settings-note" role="status">未適用　現在の出力 {outputSize(status.frame)}</span>}
      {(issue || failed) && <PlayerButton disabled={locked} onClick={onReload}>配信枠を再読込</PlayerButton>}
      <PlayerButton disabled={locked || !dirty} onClick={() => onEdit(null)}>元に戻す</PlayerButton>
      <PlayerButton variant="primary" disabled={locked || !dirty} onClick={onApply}>
        {restoring ? "復元中…" : busy ? "処理中…" : "配信枠を適用"}
      </PlayerButton>
    </div>
  </section>;
}
