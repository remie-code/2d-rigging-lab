export function parameters(slot, fps) {
  const phase = slot / fps * Math.PI;
  return {
    param_face_angle_x: 23 * Math.sin(phase),
    param_face_angle_z: 12 * Math.cos(phase),
    param_body_angle_x: 8 * Math.sin(phase - 0.4),
    param_mouth_open: 0.5 + 0.5 * Math.sin(phase * 3)
  };
}
