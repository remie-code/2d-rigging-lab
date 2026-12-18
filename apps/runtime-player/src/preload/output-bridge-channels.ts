export const outputBridgeChannels = {
  getStatus: "runtime-player:output:get-status",
  setFrame: "runtime-player:output:set-frame",
  retryFrame: "runtime-player:output:retry-frame",
  setEnabled: "runtime-player:output:set-enabled",
  retry: "runtime-player:output:retry",
  statusChanged: "runtime-player:output:status-changed"
} as const;
