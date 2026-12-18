import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PlayerSwitch, SaveStatus, SettingsPage } from "./control-window-components";

describe("Settings page shell", () => {
  it("keeps the heading, actions, tabs and save status out of the scrolling body", () => {
    const html = renderToStaticMarkup(createElement(SettingsPage, {
      title: "動きの調整", actions: "操作", tabs: "タブ", children: "調整内容",
      footer: createElement(SaveStatus, { state: "saving" })
    }));
    expect(html).toMatch(/<h1>動きの調整<\/h1>.*操作.*<\/header>タブ.*settings-scroll.*調整内容<\/div><footer>.*保存中/);
    expect(html).not.toContain("保存済み");
  });

  it.each([
    ["dirty", "未適用"], ["saving", "保存中"], ["saved", "保存済み"],
    ["save-error", "未保存"], ["read-error", "読込失敗"], ["apply-error", "未反映"]
  ] as const)("distinguishes %s from other save states and exposes retry only on failure", (state, label) => {
    const html = renderToStaticMarkup(createElement(SaveStatus, {
      state, message: "対象 https://localhost/?token=private", onRetry: vi.fn()
    }));
    expect(html).toContain(label);
    expect(html).toContain("対象");
    expect(html).not.toContain("private");
    expect(html.includes("再試行")).toBe(state.endsWith("error"));
    expect(html.includes('role="alert"')).toBe(state.endsWith("error"));
    expect(html.includes("保存済み")).toBe(state === "saved");
  });

  it.each([true, false])("labels the current switch state for keyboard users, checked=%s", checked => {
    const html = renderToStaticMarkup(createElement(PlayerSwitch, {
      checked, label: "自動受信", onChange: vi.fn(), disabled: true
    }));
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-label="自動受信"');
    expect(html).toContain(`aria-checked="${checked}"`);
    expect(html).toContain('disabled=""');
  });
});
