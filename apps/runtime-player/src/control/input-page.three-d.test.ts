import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type {
  RuntimePlayerInputProfileStatus,
  RuntimePlayerThreeDCalibrationStatus
} from "../preload/input-profile-bridge-contract";
import { IconTextButton } from "./control-window-components";
import { InputPage } from "./input-page";
import { ThreeDCalibrationStatus } from "./three-d-calibration-status";

const saved = {
  profileId: "one", displayName: "Saved test", source: "ifacialmocap", transport: "udp",
  createdAtIso: new Date(0).toISOString(), updatedAtIso: new Date(0).toISOString(),
  rangeStatus: "calibrated", calibrationSections: [{ key: "eyes-mouth", label: "Eyes and mouth", status: "ready" }]
} as const;
const profile: RuntimePlayerInputProfileStatus = {
  source: "ifacialmocap", transport: "udp", activeProfileId: "one", activeProfile: saved,
  profileMode: "saved", profiles: [saved], storage: { state: "loaded", warningMessages: [] },
  temporaryDefaultsActive: false, sessionNeutral: { capturedAtIso: new Date(0).toISOString(), frameTimestampMs: 0 },
  calibration: null
};
const initial: RuntimePlayerThreeDCalibrationStatus = {
  generation: 1, phase: "uncalibrated", profileId: "one", valid: false,
  revision: 1, tracking: "tracked", canLookForward: true, message: "Hold still"
};

function page(profileStatus: RuntimePlayerInputProfileStatus, drivenByPhysiology = false) {
  const noop = () => {};
  return renderToStaticMarkup(InputPage({
    inputStatus: null, profileStatus, receivePortInput: "51025", iphoneHostInput: "",
    inputBusy: false, calibrationName: "", lookForwardAvailable: true, drivenByPhysiology,
    onReceivePortInputChange: noop, onIphoneHostInputChange: noop, onConnectInput: noop,
    onDisconnectInput: noop, onLookForward: noop, onSetActiveProfile: noop, onUseTemporaryDefaults: noop,
    onStartCalibration: noop, onCancelCalibration: noop, onRecordCalibrationSample: noop,
    onAdvanceCalibrationPrompt: noop, onFinishCalibration: noop, onCalibrationNameChange: noop
  }));
}

function controls(overrides: Partial<RuntimePlayerThreeDCalibrationStatus>) {
  const onLookForward = vi.fn();
  const element = ThreeDCalibrationStatus({ status: { ...initial, ...overrides }, onLookForward });
  const buttons: Array<Parameters<typeof IconTextButton>[0]> = [];
  function visit(children: ReactNode) {
    Children.forEach(children, child => {
      if (!isValidElement<Parameters<typeof IconTextButton>[0] & { children?: ReactNode }>(child)) return;
      if (child.type === IconTextButton) buttons.push(child.props);
      else visit(child.props.children);
    });
  }
  visit(element);
  expect(buttons).toHaveLength(1);
  return { markup: renderToStaticMarkup(element), button: buttons[0]!, onLookForward };
}

describe("Input page calibration", () => {
  it("changes the target of Look Forward only while the 3D child is bound", () => {
    const attached = page({ ...profile, threeDCalibration: initial });
    for (const label of ["3D Look Forward", "2D Neutral", "Will save with profile", "Saved profile",
      "Use Temporary Defaults", "Hold still"]) expect(attached).toContain(label);
    const detached = page(profile);
    for (const label of ["Full Calibration", "Run Missing Only", "Calibration sections", ">Look Forward<"]) {
      expect(attached).not.toContain(label);
      expect(detached).toContain(label);
    }
    expect(detached).not.toContain("3D calibration");
    const autonomous = page({ ...profile, threeDCalibration: initial }, true);
    expect(autonomous).toContain("No tracking input on this host");
    expect(autonomous).not.toContain("Look Forward");
  });

  it("keeps saved choices selectable in temporary mode and describes the actual storage", () => {
    const temporary = page({
      ...profile, temporaryDefaultsActive: true, profileMode: "temporary-defaults",
      threeDCalibration: { ...initial, phase: "ready", valid: true, profileId: null }
    });
    expect(temporary).toContain("Session only");
    expect(temporary).toContain("Saved test");
    expect(temporary).not.toContain("Saved with profile");
    const ready = controls({ phase: "ready", valid: true });
    expect(ready.markup).toContain("Calibrated");
    expect(ready.markup).toContain("Saved with profile");
    expect(ready.button.disabled).toBe(false);
    ready.button.onClick();
    expect(ready.onLookForward).toHaveBeenCalledOnce();
  });

  it.each([
    [{ phase: "loading" }, "Checking profile"],
    [{ phase: "calibrating" }, "Calibrating"],
    [{ phase: "read-failed" }, "Existing file preserved"],
    [{ tracking: "offline" }, "No input"],
    [{ tracking: "untracked" }, "Face lost"]
  ] as const)("explains and disables unavailable actions for %s", (status, reason) => {
    const current = controls({ ...status, canLookForward: false });
    expect(current.markup).toContain(reason);
    expect(current.button.disabled).toBe(true);
    if ("phase" in status && status.phase === "read-failed") {
      expect(current.markup).toContain("Temporary Defaults");
      expect(current.markup).not.toContain("Will save with profile");
    }
  });

  it("retries via the existing action and only promises preservation when the last reference is valid", () => {
    for (const valid of [true, false]) {
      const retry = controls({ phase: "failed", valid, message: "Try again" });
      expect(retry.markup).toContain("Try again");
      expect(retry.markup).toContain("Retry once the tracking input is stable.");
      expect(retry.markup.includes("previous calibration is still active")).toBe(valid);
      expect(retry.button).toMatchObject({ label: "Retry 3D Look Forward", disabled: false });
      retry.button.onClick();
      expect(retry.onLookForward).toHaveBeenCalledOnce();
    }
  });
});
