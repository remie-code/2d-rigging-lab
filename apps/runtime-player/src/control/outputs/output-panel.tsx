import { Power, RotateCw } from "lucide-react";
import { useEffect, useState } from "react";
import type { RuntimePlayerBrowserSourceStatus } from "../../preload/browser-source-status-contract";
import {
  browserFallbackPortLabel,
  type OutputKind,
  type OutputStatus,
  type RuntimePlayerOutputApi,
  type RuntimePlayerOutputStatus
} from "../../preload/output-bridge-contract";
import { ErrorNotice, IconTextButton, Panel, StatusPill } from "../control-window-components";
import { StageFrameEditor } from "./stage-frame-controls";

const stateLabel = {
  restoring: "Restoring",
  stopped: "Stopped",
  starting: "Starting",
  running: "Running",
  stopping: "Stopping",
  error: "Error"
} satisfies Record<OutputStatus["state"], string>;

interface OutputPanelProps {
  readonly api: RuntimePlayerOutputApi;
  readonly browserStatus: RuntimePlayerBrowserSourceStatus | null;
}

export function OutputPanel({ api, browserStatus }: OutputPanelProps) {
  const [status, setStatus] = useState<RuntimePlayerOutputStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  function receive(next: RuntimePlayerOutputStatus) {
    // A delayed reply to a command can arrive after a newer notification.
    setStatus((previous) => previous && previous.revision > next.revision ? previous : next);
  }

  useEffect(() => {
    let active = true;
    const unsubscribe = api.onStatusChanged(receive);
    void api.getStatus().then(
      (next) => { if (active) receive(next); },
      () => { if (active) setFailed(true); }
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, [api, attempt]);

  function request(action: Promise<RuntimePlayerOutputStatus>) {
    void action.then(receive, () => setFailed(true));
  }

  return (
    <Panel title="Outputs">
      {status === null && !failed && <p role="status" className="text-sm text-neutral-300">Checking output settings</p>}
      {status && <StageFrameEditor api={api} status={status} onStatus={receive} />}
      {status && (
        <OutputControls
          status={status}
          browserStatus={browserStatus}
          onToggle={(kind, enabled) => request(api.setEnabled(kind, enabled))}
          onRetry={(kind) => request(api.retry(kind))}
        />
      )}
      {failed && (
        <>
          <ErrorNotice title="Could not check the output status." details={[]} />
          <IconTextButton
            icon={RotateCw}
            label="Refresh Output Status"
            variant="secondary"
            onClick={() => {
              setFailed(false);
              setAttempt((n) => n + 1);
            }}
          />
        </>
      )}
    </Panel>
  );
}

export function OutputControls({ status, browserStatus, onToggle, onRetry }: {
  readonly status: RuntimePlayerOutputStatus;
  readonly browserStatus: OutputPanelProps["browserStatus"];
  readonly onToggle: (kind: OutputKind, enabled: boolean) => void;
  readonly onRetry: (kind: OutputKind) => void;
}) {
  return (["browser", "spout2"] as const).map((kind) => {
    const name = kind === "browser" ? "Browser Source" : "Spout2";
    const { enabled, state, error, settingsError } = status[kind];
    const errors = [error, settingsError].filter((text): text is string => text !== null);
    return (
      <section key={kind} aria-label={name} className="grid min-w-0 gap-2 rounded-md border border-neutral-800 bg-[#111312] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-neutral-100">{name}</h3>
          <span role="status" aria-atomic="true">
            <span className="sr-only">{name} </span>
            <StatusPill tone={state === "error" ? "red" : state === "running" ? "teal" : "neutral"}>
              {stateLabel[state]}
            </StatusPill>
          </span>
        </div>
        {kind === "spout2" && (
          <dl className="flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-sm">
            <dt className="text-neutral-400">Sender name</dt>
            <dd className="select-all font-medium text-neutral-100">{status.senderName}</dd>
          </dl>
        )}
        {kind === "browser" && state === "running" &&
          <p className="text-xs text-neutral-300">Open Stage to copy the OBS URL.</p>}
        {kind === "browser" && state === "running" &&
          browserStatus?.statusLabel === browserFallbackPortLabel && browserStatus.browserSourceUrl && (
          <div className="grid gap-2 text-xs text-amber-200">
            <p>The usual port is busy. Use this temporary URL or free the port and restart Browser Source to restore the original URL.</p>
            <p className="select-all">{browserStatus.browserSourceUrl}</p>
          </div>
        )}
        {errors.length > 0 && (
          <ErrorNotice title={name + (error ? " error" : " settings warning")} details={errors} />
        )}
        <div className="flex flex-wrap gap-2">
          <IconTextButton
            icon={Power}
            label={(enabled ? "Stop " : "Start ") + name}
            variant={enabled ? "secondary" : "primary"}
            disabled={state === "restoring"}
            onClick={() => onToggle(kind, !enabled)}
          />
          {errors.length > 0 && (
            <IconTextButton
              icon={RotateCw}
              label={"Retry " + name}
              variant="secondary"
              onClick={() => onRetry(kind)}
            />
          )}
        </div>
      </section>
    );
  });
}
