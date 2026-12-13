export const ROLE_CSS = `
#cockpit-settings-panel-role button[aria-disabled="true"]:enabled { opacity: .65; cursor: wait; }
#cockpit-settings-panel-role h3 { margin: 12px 0 6px; }
#cockpit-settings-panel-role h3:first-of-type { margin-top: 0; }
.role-names, .role-voices {
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) repeat(2, minmax(0, 1fr));
  gap: 0 20px;
}
.role-voices { grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); }
.role-voices > *, .role-names > * { min-width: 0; }
.role-voices .verbosity { padding: 6px 0; gap: var(--row-gap); }
.role-voices .verbosity-select { min-width: 0; flex: 1; }
.role-voices .verbosity:not(.speak-start) .pill-label { flex: 0 0 var(--label-width); }
.role-actions, .role-codex, #cockpit-settings-panel-role .conversation-instruction-actions {
  margin-top: 12px;
  border-top: 1px solid var(--border);
  padding-top: 12px;
}
.role-actions, #cockpit-settings-panel-role .conversation-instruction-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.role-actions span, .role-codex small { color: var(--muted); font-size: 12px; }
.role-actions span { flex: 1 1 220px; }
.role-validation { min-height: 1.6em; }
#cockpit-settings-panel-role summary { cursor: pointer; padding: 4px 0; }
#cockpit-settings-panel-role .conversation-instruction-back { margin: 0; }
#cockpit-settings-panel-role .conversation-instruction-managed { display: flex; flex-wrap: wrap; margin: 0; }
#cockpit-settings-panel-role .conversation-instruction-managed div { border: none; padding: 0; }
#cockpit-settings-panel-role .conversation-instruction-managed :is(dt,dd) { display: inline; margin-right: 8px; }
#cockpit-settings-panel-role .conversation-instruction-soul-skill-body { white-space: pre-wrap; overflow-wrap: anywhere; }
#cockpit-settings-panel-role .cockpit-settings-prompt-slot { border: none; margin: 0; }
#cockpit-settings-panel-role textarea { line-height: 1.7; max-width: 100%; }
@media (min-width: 721px) and (min-height: 481px) {
  #cockpit-settings-panel-role :is(.role-names,.role-voices) .drawer-row:not(:first-child) > label { flex-basis: auto; }
}
@media (max-width: 720px), (max-height: 480px) {
  .role-names, .role-voices { display: block; }
  .role-voices .verbosity:not(.speak-start) .pill-label { flex-basis: auto; }
}
`;
