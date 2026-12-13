// @ts-check
import { html } from "../../vendor/htm.preact.standalone.mjs";

/** @param {import("./shared.mjs").TabProps & { open: boolean | undefined, logSlot: any, onReturnFromDetails?: (() => void) | null }} props */
export function LogTab({
  activeCategory,
  open, logSlot, onReturnFromDetails
}) {
  return html`
    <div id="cockpit-settings-panel-log" class="drawer-section log-section" data-settings-category="log" role="tabpanel" aria-labelledby="cockpit-settings-tab-log" hidden=${activeCategory !== "log"}>
      <style>${logStyles}</style>
      ${typeof logSlot === "function" ? logSlot(!!open && activeCategory === "log", onReturnFromDetails) : logSlot}
    </div>
  `;
}

const logStyles = `
.log-section:not([hidden]) { display:flex; flex-direction:column }
.log-section > :not(.feed-panel) { flex:none }
.log-section .feed-panel { height:auto; flex:1 1 0; min-height:230px; container-type:inline-size; overflow-wrap:anywhere }
.feed-tools { display:flex; flex-wrap:wrap; gap:6px 12px; align-items:center; padding:6px 10px; font-size:12px }
.feed-tools [aria-pressed=true] { border-color:var(--teal); color:var(--teal) }
.feed-tools .jump-to-latest { position:static }
.feed-live { color:var(--teal) }
.feed-stats { margin-left:auto; font-variant-numeric:tabular-nums }
.feed-panel .feed-scroll { padding:0; scrollbar-gutter:stable }
.feed-scroll > p { padding:10px }
.feed-columns, .feed-scroll .row {
  display:grid; grid-template-columns:78px 90px 14px minmax(0,1fr) minmax(0,18%);
  gap:4px; padding:9px 12px; border-bottom:1px solid var(--border);
  white-space:normal; align-items:baseline;
}
.feed-columns { background:var(--panel-raised); color:var(--fg-soft); font-size:12px; padding-right:28px }
.feed-scroll .row:nth-child(odd) { background:rgba(0,0,0,.18) }
.feed-scroll .row > * { min-width:0 }
.feed-scroll .row .time { grid-column:1; grid-row:1 }
.feed-scroll .row .who { grid-column:2; grid-row:1 }
.feed-scroll .row :is(.marker,.sub-arrow) { grid-column:3; grid-row:1 }
.feed-columns span:nth-child(3), .feed-scroll .row .text { grid-column:4; grid-row:1; white-space:pre-wrap }
.feed-columns span:last-child, .feed-scroll .row .lat { grid-column:5; grid-row:1; text-align:right; justify-content:end }
.feed-scroll .row .text:last-child, .feed-scroll .vision-marker > :is(.text,.vision-frames,img,span:not([class])) { grid-column:4/-1 }
.feed-scroll .row.feed-failure .who { color:var(--marker-barge) }
.feed-scroll .row[aria-current=true] { background:rgba(255,130,110,.12); box-shadow:inset 3px 0 var(--marker-barge) }
.feed-detail { padding-top:6px; line-height:1.8 }
.feed-meta:has(.usage-note:empty) { display:none }
@container (max-width:600px) {
  .feed-columns { display:none }
  .feed-scroll .row { grid-template-columns:68px minmax(0,1fr) 14px minmax(0,28%); padding:8px }
  .feed-scroll .row .lat { grid-column:4 }
  .feed-scroll .row > .text.text, .feed-scroll .row.vision-marker > :is(.vision-frames,img,span:not([class])) { grid-column:1/-1; grid-row:auto }
}
`;
