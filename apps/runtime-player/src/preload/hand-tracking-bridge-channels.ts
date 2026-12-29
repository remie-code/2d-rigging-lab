export const handTrackingBridgeChannels = {
  getStatus: "runtime-player:hand-tracking:get-status",
  update: "runtime-player:hand-tracking:update",
  listCameras: "runtime-player:hand-tracking:list-cameras",
  setPreview: "runtime-player:hand-tracking:set-preview",
  statusChanged: "runtime-player:hand-tracking:status-changed",
  preview: "runtime-player:hand-tracking:preview"
} as const;
