import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RuntimeExportApi } from "../preload/runtime-export-bridge-contract";
import { SettingsPageBoundary, SettingsWindow, settingsRoutes } from "../settings/settings-window";
import { CompactPlayer, restoreOnStartup } from "./compact-player";
import { PlayerTitleBar } from "./player-root";
import { notificationText, type PlayerSurfaceProps } from "./player-ui";

function props(tracking: boolean): PlayerSurfaceProps {
  return {
    capabilities: { tracking, channel: !tracking }, selection: null,
    notify: vi.fn(), showStage: vi.fn()
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("Player surfaces", () => {
  it("keeps private endpoints out of shared notices", () => {
    expect(notificationText("Error http://localhost/?token=first and ws://localhost/second"))
      .toBe("Error （URLは非表示） and （URLは非表示）");
    expect(notificationText('token=one {"access_token":"two"} Authorization: Bearer three api-key=four'))
      .not.toMatch(/one|two|three|four/);
  });

  it("restores once across repeated control mounts but keeps independent players separate", async () => {
    const restoreLastDirectory = vi.fn().mockResolvedValue({ result: "not-configured" });
    const api = { restoreLastDirectory } as unknown as RuntimeExportApi;
    await Promise.all([restoreOnStartup(api), restoreOnStartup(api)]);
    expect(restoreLastDirectory.mock.calls).toEqual([[{ reason: "startup" }]]);
    await restoreOnStartup({ ...api });
    expect(restoreLastDirectory).toHaveBeenCalledTimes(2);
  });

  it("opens settings only from the compact title and distinguishes closing from quitting", () => {
    const title = (settings: boolean) => renderToStaticMarkup(createElement(PlayerTitleBar, { settings, notify: vi.fn() }));
    expect(title(false)).toContain('aria-label="設定"');
    expect(title(false)).toContain('aria-label="終了"');
    expect(title(true)).not.toContain('aria-label="設定"');
    expect(title(true)).toContain('aria-label="設定を閉じる"');
  });

  it("offers a retry inside the failing page and restores its content when the failure clears", () => {
    const boundary = new SettingsPageBoundary({ title: "診断", children: "計測内容" });
    boundary.state = SettingsPageBoundary.getDerivedStateFromError();
    const html = renderToStaticMarkup(boundary.render());
    expect(html).toContain("<h1>診断</h1>");
    expect(html).toContain('role="alert"');
    expect(html).toContain("再試行");
    expect(html).not.toContain("計測内容");
    boundary.state = { failed: false };
    expect(boundary.render()).toBe("計測内容");
  });

  it.each([true, false])("composes only the available controls for tracking=%s", tracking => {
    vi.stubGlobal("window", { runtimePlayer: {} });
    const input = props(tracking);
    const compact = renderToStaticMarkup(createElement(CompactPlayer, input));
    expect(compact).toContain('data-testid="player-identity"');
    expect(compact).toContain('data-testid="player-stage"');
    expect(compact.includes('class="player-tracking"')).toBe(tracking);
    expect(compact.includes('class="player-channel"')).toBe(!tracking);
    const settings = renderToStaticMarkup(createElement(SettingsWindow, input));
    expect(settings).toContain('<h1>キャラクター</h1>');
    expect(settings).toContain('data-testid="player-stage"');
    expect(settings).not.toContain('class="legacy-settings"');
    expect(settings).toContain('aria-current="page"');
    expect(settings.match(/<h1>/g)).toHaveLength(1);
    const routes = settingsRoutes(input).map(route => route.id);
    expect(routes).toEqual(["characters", ...(tracking ? ["tracking"] : []), "motion", "framing", "outputs", "diagnostics"]);
  });
});
