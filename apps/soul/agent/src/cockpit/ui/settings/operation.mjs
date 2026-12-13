// @ts-check
import { html } from "../../vendor/htm.preact.standalone.mjs";

/** @param {import("./shared.mjs").TabProps & { driveSlot: any }} props */
export function OperationTab({
  activeCategory,
  driveSlot
}) {
  return html`
    <div id="cockpit-settings-panel-drive" class="drawer-section" data-settings-category="drive" role="tabpanel" aria-labelledby="cockpit-settings-tab-drive" hidden=${activeCategory !== "drive"}>
      <style>${driveCss}</style>
      <h3>会話のタイミング</h3>
      ${driveSlot}
    </div>
  `;
}

const driveCss = `
.drive-panel > label { padding:12px 0 4px; gap:var(--row-gap); background:none; border:0; }
.drive-panel .pill-label { flex:0 1 var(--label-width); color:var(--fg-soft); font-weight:600; font-size:14px; }
.drive-panel .drawer-note { margin-bottom:10px; }
.drive-panel h3 { margin-top:24px; }
.drive-status { margin:16px 0; color:var(--fg-soft); }
.drive-status strong { color:var(--teal); }
.drive-actions { display:grid; gap:12px; grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr)); }
.drive-panel .drive-actions button {
  display:grid; grid-template-columns:38px 1fr; align-items:center; gap:6px 10px;
  padding:18px 14px; text-align:left; color:var(--fg); white-space:normal; letter-spacing:normal;
}
.drive-panel [aria-disabled="true"] { opacity:.6; cursor:default; }
.drive-actions svg { width:38px; padding:8px; background:color-mix(in srgb,var(--teal) 12%,transparent); border-radius:9px; grid-row:span 2; fill:none; stroke:var(--teal); stroke-width:1.5; }
.drive-actions small { font-weight:400; color:var(--fg-soft); font-size:12px; }
.drive-panel .fire-note { display:block; margin-top:10px; white-space:normal; }
`;
