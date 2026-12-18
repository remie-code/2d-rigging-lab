// Remie rev 2242. Keep one v1 placement across every render of this fixture.
export const legacy = {
  coordinateSpace: "stage-viewport-px-v1", zoomScale: 1.75, pan: { x: -171, y: 260 }
};
const original = { logicalWidth: 1080, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1920 };
const wide = { ...original, logicalWidth: 1620, pixelWidth: 1620 };
const reduced = { ...wide, pixelWidth: 1080, pixelHeight: 1280 };
export const captures = {
  neutral: { frame: original, width: 1080, height: 1920, neutral: true },
  old: { frame: original, width: 1080, height: 1920, send: true },
  wide: { frame: wide, width: 1620, height: 1920, send: true },
  reduced: { frame: reduced, width: 1080, height: 1280, send: true },
  preview: { frame: wide, width: 1600, height: 1280 },
  browserOld: { frame: original, width: 1600, height: 1920, browser: true },
  browserWide: { frame: reduced, width: 1600, height: 1280, browser: true },
  browserTall: { frame: wide, width: 1080, height: 1600, browser: true }
};

export function pose(payload) {
  const { packageId, packageRevision } = payload.summary;
  return {
    schemaVersion: "runtime-player-live-parameter-frame-v1",
    runtimeExport: { packageId, packageRevision, loadedAtIso: payload.loadedAtIso },
    sequence: 1, producedAtIso: payload.loadedAtIso, sourceFrameTimestampMs: 0,
    parameterValues: { param_face_angle_z: 30, param_face_angle_x: 30, param_body_angle_z: 10 }
  };
}
