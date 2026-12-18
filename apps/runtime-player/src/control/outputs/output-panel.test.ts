import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { browserFallbackPortLabel } from "../../preload/output-bridge-contract";
import { defaultStageFrame } from "../../shared/stage-frame";
import type { RuntimePlayerBrowserSourceStatus } from "../../preload/browser-source-status-contract";
import { IconTextButton } from "../control-window-components";
import { OutputControls } from "./output-panel";

describe("output controls", () => {
  it("offers independent starts and omits inactive browser connection guidance", () => {
    const stopped = { enabled: false, state: "stopped", error: null, settingsError: null } as const;
    const markup = renderToStaticMarkup(OutputControls({
      status: {
        revision: 1, senderName: "RiggingLab-Stage-slot", browser: stopped, spout2: stopped,
        frame: defaultStageFrame, frameError: null
      },
      browserStatus: null, onToggle: vi.fn(), onRetry: vi.fn()
    }));
    expect(markup).toContain("Start Browser Source");
    expect(markup).toContain("Start Spout2");
    expect(markup).not.toContain("copy the OBS URL");
    expect(markup).not.toContain("Retry");
  });

  it("shows the temporary URL, sender, errors and separate actions", () => {
    const onToggle = vi.fn();
    const onRetry = vi.fn();
    const nodes = OutputControls({
      status: {
        revision: 3,
        frame: defaultStageFrame, frameError: null,
        senderName: "RiggingLab-Stage-slot",
        browser: { enabled: true, state: "running", error: null, settingsError: null },
        spout2: { enabled: true, state: "error", error: "同名が使用中", settingsError: "保存失敗" }
      },
      browserStatus: {
        statusLabel: browserFallbackPortLabel,
        browserSourceUrl: "http://127.0.0.1:12345/stage?token=test"
      } as RuntimePlayerBrowserSourceStatus,
      onToggle, onRetry
    });
    const markup = renderToStaticMarkup(nodes);
    for (const word of ["temporary URL", "127.0.0.1:12345", "Sender name", "RiggingLab-Stage-slot", "同名が使用中", "保存失敗", "Retry Spout2", "Stop Browser Source", "Stop Spout2"]) {
      expect(markup).toContain(word);
    }
    function clickButtons(children: ReactNode) {
      Children.forEach(children, (child) => {
        if (!isValidElement<{ children?: ReactNode; onClick?: () => void }>(child)) return;
        if (child.type === IconTextButton) child.props.onClick?.();
        else clickButtons(child.props.children);
      });
    }
    clickButtons(nodes);
    expect(onToggle.mock.calls).toEqual([["browser", false], ["spout2", false]]);
    expect(onRetry.mock.calls).toEqual([["spout2"]]);
  });
});
