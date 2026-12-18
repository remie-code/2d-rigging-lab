import { createPortal } from "react-dom";
import { createContext, useContext, useLayoutEffect, useEffect, useRef, useState, type ReactNode, type CSSProperties } from "react";
import { ChevronDown, RotateCcw } from "lucide-react";
import { PlayerButton, SaveStatus } from "../control-window-components";
import { notificationText, type PlayerSurfaceProps } from "../player-ui";
import { watchStatus } from "./tracking-strip";

export type PanelProps = Pick<PlayerSurfaceProps, "openPage">;
type StatusSource<T> = {
  getStatus: () => Promise<T>;
  onStatusChanged: (listener: (status: T) => void) => () => void;
};

export function useMotionStatus<T>(source: StatusSource<T>, revision?: (value: T) => number) {
  const [status, set] = useState<T | null>();
  const watch = useRef<ReturnType<typeof watchStatus> | null>(null);
  useEffect(() => {
    const subscription = watchStatus(source, set, revision);
    watch.current = subscription;
    return () => {
      subscription.dispose();
      watch.current = null;
    };
  }, [source, revision]);
  return { status, read: () => { void watch.current?.read(); } };
}

type Command = () => Promise<{ result: string }>;
type Profile = { kind: string; readFailed?: boolean; warningMessages: readonly string[] };

// The notification stream owns the values. Replies only settle the operation,
// and never replace the latest snapshot with the state at the time of dispatch.
export function useMotionSave(profile: Profile, retrySave: Command, read: () => void, part: string) {
  const [retry, setRetry] = useState<Command | null>(null);
  const [pending, setPending] = useState(false);
  const generation = useRef(0);
  useLayoutEffect(() => {
    setRetry(null);
    setPending(false);
    return () => { generation.current++; };
  }, [part]);
  async function send(command: Command) {
    const id = ++generation.current;
    setPending(true);
    setRetry(null);
    try {
      const result = await command();
      if (id !== generation.current) return;
      if (result.result !== "ok" && result.result !== "save-failed") setRetry(() => command);
    } catch {
      if (id === generation.current) setRetry(() => command);
    } finally {
      if (id === generation.current) {
        setPending(false);
        read();
      }
    }
  }
  const failed = profile.kind === "save-failed";
  const loading = profile.kind === "load-warning";
  const saving = pending || profile.kind === "saving" || profile.kind === "unsaved";
  const footer = retry ? <SaveStatus state="apply-error" message="変更を確認できません" onRetry={() => void send(retry)} />
    : failed && profile.readFailed ? <SaveStatus state="read-error" message="ウィンドウの設定" onRetry={() => void send(retrySave)} />
    : failed ? <SaveStatus state="save-error" onRetry={() => void send(retrySave)} />
    : loading ? <SaveStatus state="read-error" message="保存設定を確認してください" />
    : saving ? <SaveStatus state="saving" />
    : profile.kind === "default" || profile.kind === "auto-mapped" ? <span className="settings-note">初期値</span>
    : profile.kind === "stale" ? <span className="settings-note">以前の設定をすべて復元できませんでした</span>
    : <SaveStatus state="saved" />;
  return { send, footer };
}

// Keep tabs mounted through asynchronous status changes. Only the panel
// content and actions belong to the current editor.
export const MotionFooter = createContext<HTMLElement | null>(null);

export function MotionShell({ children, footer, reset }: {
  children: ReactNode; footer?: ReactNode; reset?: ReactNode;
}) {
  const host = useContext(MotionFooter);
  const actions = <>{reset}{footer}</>;
  return <div role="tabpanel" id="motion-panel" aria-labelledby="motion-current">
    {children}
    {host ? createPortal(actions, host) : actions}
  </div>;
}

export function motionKey(model: { packageId: string; packageRevision: number; loadedAtIso: string }) {
  return JSON.stringify([model.packageId, model.packageRevision, model.loadedAtIso]);
}

export function MotionLoadFailure({ target, openPage }: PanelProps & { target: string }) {
  return <MotionShell footer={<SaveStatus state="read-error" />}>
    <p role="alert">{target}の保存設定を読み込めませんでした。元の設定を保護するため変更できません。</p>
    <p className="settings-note">キャラクターでモデルを読み込み直してください。</p>
    <PlayerButton onClick={() => openPage?.("characters")}>キャラクターを開く</PlayerButton>
  </MotionShell>;
}

export function MotionWaiting({ openPage, status, read }: PanelProps & {
  status: unknown; read: () => void;
}) {
  return <MotionShell footer={status === null && <SaveStatus state="read-error" onRetry={read} />}>
    <div className="settings-row">{status === undefined ? "設定を読み込んでいます…" :
      status === null ? "設定を取得できませんでした。" : <>2Dモデルを選択してください。
        <PlayerButton onClick={() => openPage?.("characters")}>キャラクターを開く</PlayerButton></>}</div>
  </MotionShell>;
}

export function Warnings({ messages }: { messages: readonly string[] }) {
  if (!messages.length) return null;
  return <div className="motion-warnings" role="alert">{messages.map((text, index) => <p key={index}>{notificationText(text)}</p>)}</div>;
}

export function Reset({ label, onClick, disabled = false }: { label: string; onClick: () => void; disabled?: boolean }) {
  return <PlayerButton variant="ghost" className="motion-reset" onClick={onClick} disabled={disabled}>
    <RotateCcw size={18} aria-hidden="true" />{label}
  </PlayerButton>;
}

export function Part({ label, options, selected, choose, icon, children }: {
  label: string; options: readonly { id: string; label: string }[];
  selected: string; choose: (id: string) => void; icon?: ReactNode; children?: ReactNode;
}) {
  const text = options.find(option => option.id === selected)?.label;
  return <div className="settings-row motion-part">
    <span>{label}</span>
    <div className="motion-picker">
      {icon}
      <select aria-label={label} value={selected} title={text} onChange={event => choose(event.currentTarget.value)}>
        {options.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
      </select>
      <ChevronDown size={19} aria-hidden="true" />
    </div>
    {children}
  </div>;
}

export function Slider({ label, value, min = 0, max = 1, step = .01, onChange, disabled = false, ends, unit = "" }: {
  label: string; value: number; min?: number; max?: number; step?: number; disabled?: boolean;
  onChange: (value: number) => void; ends?: readonly [string, string]; unit?: string;
}) {
  const [dragging, setDragging] = useState<number>();
  const current = dragging ?? value;
  const start = Math.min(value, min);
  const end = Math.max(value, max);
  const percent = (current - start) / (end - start) * 100;
  const number = current.toFixed(step >= 1 ? 0 : step >= .1 ? 1 : 2) + unit;
  return <label className={ends ? "motion-tone" : "motion-range"}>
    <span>{label}</span>
    <span className="motion-track">
      <input type="range" value={current} min={start} max={end} step={step} disabled={disabled}
        aria-label={label} aria-valuetext={ends ? ends.join(" 〜 ") + "、" + Math.round(percent) + "%" : number}
        style={{ "--fill": percent + "%" } as CSSProperties}
        onPointerDown={() => setDragging(value)} onLostPointerCapture={() => setDragging(undefined)}
        onPointerUp={() => setDragging(undefined)} onBlur={() => setDragging(undefined)}
        onInput={event => {
          const next = event.currentTarget.valueAsNumber;
          if (dragging !== undefined) setDragging(next);
          onChange(next);
        }} />
      {ends && <span className="motion-ends" aria-hidden="true"><span>{ends[0]}</span><span>{ends[1]}</span></span>}
    </span>
    {!ends && <output aria-hidden="true">{number}</output>}
  </label>;
}
