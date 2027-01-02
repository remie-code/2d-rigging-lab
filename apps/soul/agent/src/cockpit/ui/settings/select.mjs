// @ts-check
import { html } from "../../vendor/htm.preact.standalone.mjs";

/** @param {any} event */
function showPreview({ currentTarget: select }) {
  const preview = select.nextElementSibling;
  if (!preview?.showPopover || !preview.dataset.label || select.scrollWidth <= select.clientWidth) return;
  preview.showPopover({ source: select });
  preview.scrollTop = 0;
}

/** @param {any} event */
function hidePreview({ currentTarget: select }) {
  select.nextElementSibling?.hidePopover?.();
}

/** @param {any} event */
function previewWheel(event) {
  const preview = event.currentTarget.nextElementSibling;
  if (!preview?.showPopover || !preview.matches(":popover-open") || event.ctrlKey) return;
  if (preview.scrollHeight <= preview.clientHeight) return;
  event.preventDefault();
  preview.scrollTop += event.deltaY;
}

/** @param {any} event */
function previewKey(event) {
  const preview = event.currentTarget.nextElementSibling;
  if (!preview?.showPopover || !preview.matches(":popover-open")) return;
  if (event.key === "PageDown" || event.key === "PageUp") {
    event.preventDefault();
    preview.scrollTop += (event.key === "PageDown" ? 1 : -1) * preview.clientHeight * 0.8;
  } else {
    hidePreview(event);
    if (event.key === "Escape") event.stopPropagation();
  }
}

/**
 * 選択と変更通知はブラウザに任せる。全文確認には公開用ラベルだけを使う。
 * @param {{ id?: string; className?: string; options: readonly {value: string; label: string}[];
 *   value?: string; onChange?: (ev: any) => void; disabled?: boolean; describedBy?: string }} props
 */
export function SettingsSelect({ id, className, options, value, onChange, disabled, describedBy }) {
  const label = (options.find(o => o.value === value) ?? options[0])?.label ?? "";
  return html`
    <select id=${id} class=${className || "drawer-select"} data-settings-select=""
      value=${value} onChange=${onChange} disabled=${disabled} aria-describedby=${describedBy}
      onFocus=${showPreview} onBlur=${hidePreview} onMouseEnter=${showPreview}
      onMouseLeave=${hidePreview} onMouseDown=${hidePreview} onKeyDown=${previewKey} onWheel=${previewWheel}>
      ${options.map(o => html`<option key=${o.value} value=${o.value}>${o.label}</option>`)}
    </select>
    <span class="settings-select-preview" popover="manual" aria-hidden="true" data-label=${label}></span>
  `;
}

export const SELECT_CSS = `
select[data-settings-select] {
  min-width: 0;
  max-width: 100%;
  text-overflow: ellipsis;
  overflow: hidden;
  white-space: nowrap;
}
.settings-select-preview { display: none; }
.settings-select-preview:popover-open {
  display: block;
  position: fixed;
  inset: auto;
  position-area: bottom span-all;
  position-try-fallbacks: flip-block;
  justify-self: anchor-center;
  width: min(36rem, 94vw);
  max-height: 40dvh;
  margin: 3px 0;
  pointer-events: none;
}
.settings-select-preview::after { content: attr(data-label); }
.settings-select-preview:popover-open {
  box-sizing: border-box;
  padding: 8px;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg);
  color: var(--fg);
  font: inherit;
}
@supports (appearance: base-select) {
  select[data-settings-select], select[data-settings-select]::picker(select) {
    appearance: base-select;
  }
  select[data-settings-select]::picker-icon { display: none; }
  select[data-settings-select]::picker(select) {
    box-sizing: border-box;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--bg);
    color: var(--fg);
    font: inherit;
    overflow: auto;
    width: min(94vw, max(anchor-size(width), 24rem));
    max-height: 45dvh;
    padding: 4px;
  }
  select[data-settings-select] option {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    padding: 6px;
    border-radius: 4px;
  }
  select[data-settings-select] option:checked { color: var(--teal); }
  select[data-settings-select] option:is(:hover, :focus-visible) {
    background: color-mix(in srgb, var(--teal) 15%, var(--bg));
  }
}
`;
