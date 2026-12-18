export const inputPreferencesBridgeChannels = {
  getStatus: "runtime-player:input-preferences:get-status",
  update: "runtime-player:input-preferences:update",
  retrySave: "runtime-player:input-preferences:retry-save",
  reload: "runtime-player:input-preferences:reload",
  statusChanged: "runtime-player:input-preferences:status-changed"
} as const;
