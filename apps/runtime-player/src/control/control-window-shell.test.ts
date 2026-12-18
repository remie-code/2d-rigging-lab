import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { CharacterSelectionStatus } from "../preload/character-bridge-contract";
import { ControlWindowRoleBadge, ControlWindowShell } from "./control-window-shell";

describe("Control Window model switching", () => {
  function button(markup: string, label: string) {
    const match = markup.match(/<button\b.*?<\/button>/g)?.find(item => item.includes(`>${label}<`));
    expect(match).toBeDefined();
    return match;
  }

  function render(selectionStatus: CharacterSelectionStatus) {
    return renderToStaticMarkup(createElement(ControlWindowShell, {
      selectionStatus, activePage: "overview", children: null,
      runtimeExportLabel: "Old 2D", runtimeExportTone: "teal", runtimeExportBusy: false,
      inputLabel: "Connected", inputTone: "teal", profileLabel: "Profile", profileTone: "teal",
      liveLabel: "Ready", lookForwardDisabled: false, onSelectPage: vi.fn(),
      onOpenRuntimeExport: vi.fn(), onLookForward: vi.fn(), onFocusStage: vi.fn()
    }));
  }

  it("keeps the preview reachable from the header and restores 2D navigation on return", () => {
    const threeD: CharacterSelectionStatus = {
      selectedModelId: "sky", warningMessage: null, displayedModelId: "sky", displayedKind: "3d",
      previewVisible: false
    };
    const hidden = render(threeD);
    expect(hidden).toContain("Model 3D");
    expect(button(hidden, "Show 3D Preview")).not.toContain('disabled=""');
    expect(hidden).toContain("Open 2D Export");
    expect(hidden).toContain("Live Controller");
    expect(hidden).toContain(">Input<");
    expect(hidden).not.toContain("Old 2D");
    expect(hidden).not.toContain(">Mapping<");
    expect(hidden).not.toContain(">Channel<");
    const visible = render({ ...threeD, previewVisible: true });
    expect(button(visible, "3D Preview Visible")).toContain('disabled=""');
    expect(visible).not.toContain("Focus 3D Preview");

    const twoD = render({ selectedModelId: "day", warningMessage: null, displayedKind: "2d" });
    expect(twoD).toContain("Focus Stage");
    expect(twoD).toContain(">Mapping<");
    expect(twoD).toContain(">Channel<");
    expect(twoD).not.toContain("3D Preview");
  });

  it("does not label the previous model as active during a switch or after the target failed", () => {
    const empty = {
      selectedModelId: "day", warningMessage: null, requestedModelId: "sky",
      displayedModelId: null, displayedKind: null, savedModelId: "day"
    };
    const loading = render({ ...empty, loading: true });
    expect(loading).toContain("Model Loading");
    for (const label of ["Opening", "Focus Stage"]) {
      expect(button(loading, label)).toContain('disabled=""');
    }
    const failed = render({ ...empty, errorMessage: "3D runtime missing." });
    expect(failed).toContain("Model Unavailable");
    expect(failed).not.toContain("Old 2D");
  });
});

describe("Control Window role badge", () => {
  it("renders the Tracking Host label with its accent colour", () => {
    const markup = renderToStaticMarkup(
      createElement(ControlWindowRoleBadge, {
        role: { id: "trackingHost", label: "Tracking Host" }
      })
    );

    expect(markup).toContain("Tracking Host");
    // Text + colour double-encoding: the teal accent class is present.
    expect(markup).toContain("text-teal-200");
  });

  it("renders the Autonomous Host label with a distinct accent colour", () => {
    const markup = renderToStaticMarkup(
      createElement(ControlWindowRoleBadge, {
        role: { id: "autonomousHost", label: "Autonomous Host" }
      })
    );

    expect(markup).toContain("Autonomous Host");
    expect(markup).toContain("text-violet-200");
    // The two roles do not share an accent colour.
    expect(markup).not.toContain("text-teal-200");
  });
});
