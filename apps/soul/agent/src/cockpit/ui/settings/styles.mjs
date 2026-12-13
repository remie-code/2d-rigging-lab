import { SELECT_CSS } from "./select.mjs";

export const SETTINGS_CSS = `
.cockpit-settings-backdrop {
  position: fixed;
  inset: 0;
  z-index: 20;
  display: grid;
  place-items: center;
  background: rgba(5, 8, 12, 0.72);
}
.cockpit-settings-backdrop[hidden], .cockpit-settings-modal[hidden] { display: none; }
.cockpit-settings-modal {
  --label-width: 155px;
  --row-gap: 12px;
  display: flex;
  flex-direction: column;
  width: min(980px, 100vw - 20px);
  height: min(820px, 100dvh - 20px);
  padding: 16px 20px 12px;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: 0 18px 70px rgba(0, 0, 0, 0.52);
  overflow-wrap: anywhere;
}
.cockpit-settings-head h2 { color: var(--fg); text-transform: none; letter-spacing: 0; font-size: 18px; }
.cockpit-settings-close { margin-left: auto; }
.cockpit-settings-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 0 22px;
  margin: 4px 0 8px;
  border-bottom: 1px solid var(--border);
}
.cockpit-settings-tabs .cockpit-settings-tab {
  background: transparent;
  border: none;
  border-bottom: 2px solid transparent;
  border-radius: 0;
  color: var(--fg-soft);
  padding: 9px 2px;
  font-weight: 600;
}
.cockpit-settings-tabs .cockpit-settings-tab[aria-selected="true"] { color: var(--teal); border-color: var(--teal); }
.cockpit-settings-modal :focus-visible { outline: 2px solid var(--teal); outline-offset: 2px; }
.cockpit-settings-dirty-warning {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 6px;
  color: var(--speaking);
  max-height: 35dvh;
  overflow: auto;
}
.cockpit-settings-dirty-warning span { margin-right: auto; }
.cockpit-settings-prompt-slot { border-top: 1px solid var(--border); margin-top: 8px; }

/* 各タブでスクロールバーとフォーカス枠の余白を常に確保する。 */
.cockpit-settings-modal [role="tabpanel"] {
  flex: 1 1 0;
  min-height: 0;
  overflow: auto;
  scrollbar-gutter: stable;
  padding: 10px 6px;
  border-top: none;
  scroll-padding: 8px;
}
.cockpit-settings-modal h3 {
  display: flex;
  align-items: center;
  gap: 14px;
  font-size: 13px;
}
.cockpit-settings-modal h3::after { content: ""; flex: 1; height: 1px; background: var(--border); }
.cockpit-settings-modal .drawer-row { gap: 6px var(--row-gap); padding: 6px 0; }
.cockpit-settings-modal .drawer-row > * { min-width: 0; max-width: 100%; }
.cockpit-settings-modal .drawer-row > label:not([class]) {
  flex-basis: var(--label-width);
  color: var(--fg-soft);
  font-weight: 600;
}
.cockpit-settings-modal .vision-history-settings .drawer-row > label { flex-basis: auto; }
.cockpit-settings-modal .drawer-note { padding-left: calc(var(--label-width) + var(--row-gap)); gap: 4px 12px; }
.cockpit-settings-modal .drawer-row > :is(.drawer-select, input[type="text"], input[type="url"]) {
  flex: 1 1 0;
  min-width: 0;
}
.cockpit-settings-modal input:is([type="number"], [type="url"]) {
  background: var(--bg);
  color: var(--fg);
  border: 1px solid var(--border);
  border-radius: 8px;
  font: inherit;
  padding: 6px 8px;
}
.cockpit-settings-modal input[type="checkbox"] {
  appearance: none;
  flex: none;
  width: 34px;
  height: 20px;
  padding: 3px;
  margin: 0;
  border: none;
  border-radius: 12px;
  background: #434e5b;
  vertical-align: middle;
  cursor: pointer;
}
.cockpit-settings-modal input[type="checkbox"]::before {
  content: "";
  display: block;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--fg);
}
.cockpit-settings-modal input[type="checkbox"]:checked { background: var(--teal); }
.cockpit-settings-modal input[type="checkbox"]:checked::before { transform: translateX(14px); background: var(--bg); }
.cockpit-settings-modal input:disabled { opacity: .6; cursor: default; }
.cockpit-settings-modal :is(.btn-primary, .btn-start, .btn-discord-join) {
  color: var(--bg);
  background: var(--teal);
  font-weight: 600;
}
.cockpit-settings-modal .conversation-instruction-editor-head { flex-wrap: wrap; }
@media (max-width: 720px), (max-height: 480px) {
  .cockpit-settings-modal { padding: 8px; --row-gap: 6px; }
  .cockpit-settings-tabs { gap: 0 10px; }
  .cockpit-settings-tabs .cockpit-settings-tab { font-size: 12px; padding: 6px 1px; }
  .cockpit-settings-modal .drawer-note { padding-left: 0; }
  .cockpit-settings-modal .drawer-row > :is(label:not([class]), .drawer-select, input[type="text"], input[type="url"]) {
    flex-basis: 100%;
  }
}
@media (forced-colors: active) {
  .cockpit-settings-modal input[type="checkbox"] { appearance: auto; }
  .cockpit-settings-modal input[type="checkbox"]::before { display: none; }
}
${SELECT_CSS}
`;
