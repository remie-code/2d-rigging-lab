import { Check, RotateCw, Undo2 } from "lucide-react";
import { useState } from "react";
import type { RuntimePlayerOutputApi, RuntimePlayerOutputStatus } from "../../preload/output-bridge-contract";
import { defaultStageFrame, parseStageFrame, type StageFrame } from "../../shared/stage-frame";
import { ErrorNotice, IconTextButton, StatusPill } from "../control-window-components";

const fieldClass = "min-h-10 min-w-0 rounded-md border border-neutral-700 bg-neutral-950 px-2 text-sm text-neutral-100 outline-none focus:border-teal-500";
const labelClass = "grid min-w-0 gap-1 text-xs font-semibold text-neutral-400";
const baseWidth = defaultStageFrame.logicalWidth;
const logicalHeight = defaultStageFrame.logicalHeight;
const widths = [...Array.from({ length: 16 }, (_, i) => baseWidth + 180 * i), 3840];
const scales = new Map([[1920, "Full"], [1440, "3/4"], [1280, "2/3"], [960, "1/2"]]);

// Vary one axis of the settings at a time. Never round a fractional output width.
export function frameForOutput(logicalWidth: number, pixelHeight: number): StageFrame | null {
  return parseStageFrame({
    logicalWidth, logicalHeight, pixelWidth: logicalWidth * pixelHeight / logicalHeight, pixelHeight
  });
}

function outputSize(frame: StageFrame) {
  return `${frame.pixelWidth} × ${frame.pixelHeight} px`;
}

function sameFrame(a: StageFrame, b: StageFrame) {
  return a.logicalWidth === b.logicalWidth && a.pixelHeight === b.pixelHeight;
}

export function StageFrameEditor({ api, status, onStatus }: {
  readonly api: RuntimePlayerOutputApi;
  readonly status: RuntimePlayerOutputStatus;
  readonly onStatus: (next: RuntimePlayerOutputStatus) => void;
}) {
  const [draft, setDraft] = useState<StageFrame | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function request(frame: StageFrame | null) {
    setBusy(true);
    setFailed(false);
    try {
      const next = await (frame ? api.setFrame(frame) : api.retryFrame());
      onStatus(next);
      // Reloading a repaired file can recover a different frame. Keep pending edits.
      if (!next.frameError && draft && sameFrame(next.frame, draft)) setDraft(null);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return <StageFrameControls
    status={status} draft={draft} busy={busy} failed={failed}
    onEdit={(next) => {
      setDraft(next && !sameFrame(next, status.frame) ? next : null);
      setFailed(false);
    }}
    onApply={() => { if (draft) void request(draft); }}
    onReload={() => void request(null)}
  />;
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

  return (
    <section aria-label="Stage Frame" className="grid min-w-0 gap-2 rounded-md border border-neutral-800 bg-[#111312] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-neutral-100">Stage Frame</h3>
        <span role="status" aria-atomic="true">
          <StatusPill tone={dirty ? "amber" : "neutral"}>
            {restoring ? "Restoring" : busy ? "Updating" : dirty ? "Unsaved" : outputSize(status.frame)}
          </StatusPill>
        </span>
      </div>
      <fieldset disabled={locked} className="grid min-w-0 gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,12rem),1fr))]">
        <label className={labelClass}>
          Extra width per side
          <select className={fieldClass} value={frame.logicalWidth}
            onChange={event => select(Number(event.target.value), frame.pixelHeight)}>
            {widthOptions.map(width => (
              <option key={width} value={width} disabled={!frameForOutput(width, frame.pixelHeight)}>
                {`+${(width - baseWidth) / 2} · ${width} × ${logicalHeight}`}
              </option>
            ))}
          </select>
        </label>
        <label className={labelClass}>
          Output resolution
          <select className={fieldClass} value={frame.pixelHeight}
            onChange={event => select(frame.logicalWidth, Number(event.target.value))}>
            {heights.map(height => {
              const option = frameForOutput(frame.logicalWidth, height);
              return (
                <option key={height} value={height} disabled={!option}>
                  {scales.get(height) ?? "Custom"} · {option ? outputSize(option) : "Unavailable"}
                </option>
              );
            })}
          </select>
        </label>
      </fieldset>
      <p className="text-xs text-neutral-300">
        Widen both sides to keep the face in frame. Lower resolution keeps the same view.
        Match the source height in OBS to keep the face the same size.
      </p>
      {widths.some(width => !frameForOutput(width, frame.pixelHeight)) && (
        <p className="text-xs text-amber-200">Choose Full resolution to unlock all widths.</p>
      )}
      {dirty && <p role="status" className="text-xs text-neutral-300">
        Current output {outputSize(status.frame)} → {outputSize(frame)}
      </p>}
      {status.frameError && <ErrorNotice title="Stage frame settings" details={[status.frameError]} />}
      {failed && <ErrorNotice title="Could not confirm the frame settings." details={[]} />}
      {(status.frameError || failed) && dirty && (
        <p className="text-xs text-neutral-300">
          Reload Frame reads the saved settings and keeps your edits in the form.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <IconTextButton icon={Check} label="Apply Frame" variant="primary"
          disabled={locked || !dirty} onClick={onApply} />
        {dirty && <IconTextButton icon={Undo2} label="Discard" variant="ghost"
          disabled={locked} onClick={() => onEdit(null)} />}
        {(status.frameError || failed) && <IconTextButton icon={RotateCw} label="Reload Frame" variant="secondary"
          disabled={locked} onClick={onReload} />}
      </div>
    </section>
  );
}
