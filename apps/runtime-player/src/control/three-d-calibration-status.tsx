import type { ReactElement } from "react";
import { Crosshair } from "lucide-react";
import type { RuntimePlayerThreeDCalibrationStatus } from "../preload/input-profile-bridge-contract";
import { IconTextButton, StatusPill, StatusRow } from "./control-window-components";

const phaseLabels = {
  loading: "Loading",
  uncalibrated: "Not calibrated",
  calibrating: "Calibrating",
  ready: "Calibrated",
  failed: "Calibration failed",
  "read-failed": "Cannot read calibration"
};

export function ThreeDCalibrationStatus({ status, onLookForward, disabled = false }: {
  readonly status: RuntimePlayerThreeDCalibrationStatus;
  readonly onLookForward?: () => void;
  readonly disabled?: boolean;
}): ReactElement {
  const { phase, tracking } = status;
  const failed = phase === "failed" || phase === "read-failed";
  const storage = phase === "loading" ? "Checking profile"
    : phase === "read-failed" ? "Existing file preserved"
    : status.profileId === null ? "Session only"
    : status.valid ? "Saved with profile" : "Will save with profile";

  return (
    <section aria-label="3D calibration" className="grid gap-2 rounded-md border border-neutral-800 bg-neutral-950 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-neutral-100">3D calibration</h3>
        <StatusPill tone={failed ? "red" : status.valid && phase === "ready" ? "teal" : "amber"}>
          {phaseLabels[phase]}
        </StatusPill>
      </div>
      <dl className="grid gap-1">
        <StatusRow label="Tracking" value={
          tracking === "offline" ? "No input" : tracking === "tracked" ? "Tracking" : "Face lost"
        } />
        <StatusRow label="Storage" value={storage} />
      </dl>
      <div role="status" className="grid gap-1 text-sm text-neutral-300">
        <p>{status.message}</p>
        {phase === "read-failed" ? (
          <p>Choose another saved profile or use Temporary Defaults on the Input page to calibrate for this session.</p>
        ) : (
          <>
            {phase === "failed" && status.valid ? <p>The previous calibration is still active.</p> : null}
            {phase === "failed" ? <p>Retry once the tracking input is stable.</p> : null}
            {tracking === "offline" ? <p>Connect iFacialMocap and check the incoming data.</p>
              : tracking === "untracked" ? <p>Face the camera to resume tracking.</p>
              : phase !== "loading" ? <p>Look straight ahead and hold still for at least 0.8 seconds.</p> : null}
          </>
        )}
      </div>
      {onLookForward ? (
        <IconTextButton
          icon={Crosshair}
          label={phase === "failed" ? "Retry 3D Look Forward" : "3D Look Forward"}
          onClick={onLookForward}
          disabled={disabled || !status.canLookForward}
          variant="primary"
        />
      ) : null}
    </section>
  );
}
