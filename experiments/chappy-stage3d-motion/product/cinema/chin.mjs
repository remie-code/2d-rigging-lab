// Leave some of the raised arm's pose in the solve. A full constraint puts the
// wrist at the W3 thinking grip, a little too low for the cinema close-up.
export const follow = 0.8

// Root-space rotation vectors (degrees). Each correction applies to the whole
// held pose, independently of camera, gaze targets and the frame rate.
const reach = {
  'rotation.UpperArm.R': [-10.1, -8.5, -6.2],
  'rotation.LowerArm.R': [-6.1, -5.5, -3.4],
  'rotation.Hand.R': [-4.5, -2.5, -1.8]
}

export function raisedArm(target, rotation, progress) {
  const axis = reach[target]
  if (!axis || !progress) return rotation
  // The FK fraction shrinks during the approach. Compensate smoothly to
  // avoid overshooting the cheek before the hand comes to rest.
  const scale = (1 - follow) * progress / (1 - follow * progress)
  const degrees = Math.hypot(...axis)
  const half = degrees * scale * Math.PI / 360
  const [x, y, z] = axis.map(n => n * Math.sin(half) / degrees)
  const w = Math.cos(half)
  const [a, b, c, d] = rotation
  return [
    w * a + x * d + y * c - z * b,
    w * b + y * d + z * a - x * c,
    w * c + z * d + x * b - y * a,
    w * d - x * a - y * b - z * c
  ]
}
