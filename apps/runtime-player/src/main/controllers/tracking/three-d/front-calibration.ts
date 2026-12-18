import { validPose, type Observation, type Pose, type Vector } from "./observation";

function delta(from: number, to: number): number {
  const angle = (to - from) % 360;
  return angle > 180 ? angle - 360 : angle < -180 ? angle + 360 : angle;
}

export function zeroPose(): Pose {
  return {
    headDeg: { x: 0, y: 0, z: 0 }, positionM: { x: 0, y: 0, z: 0 },
    leftEyeDeg: { x: 0, y: 0, z: 0 }, rightEyeDeg: { x: 0, y: 0, z: 0 }
  };
}

/** Keep only the first pose and running sums, even for very high input rates. */
export class FrontCalibration {
  private first?: Pose;
  private firstMs = 0;
  private count = 0;
  private readonly sum = zeroPose();

  add(sample: Observation, nowMs: number): Pose | "waiting" | "failed" {
    if (!sample.tracked) return "failed";
    if (!this.first) {
      this.first = sample;
      this.firstMs = nowMs;
    }
    const { headDeg: head, positionM: position } = this.first;
    const change: Vector = {
      x: delta(head.x, sample.headDeg.x),
      y: delta(head.y, sample.headDeg.y),
      z: delta(head.z, sample.headDeg.z)
    };
    const distance = Math.hypot(
      sample.positionM.x - position.x,
      sample.positionM.y - position.y,
      sample.positionM.z - position.z
    );
    // Inclusive boundaries, allowing only decimal subtraction roundoff (e.g. 0.14 - 0.10).
    if (Math.hypot(change.x, change.y, change.z) > 8 + 1e-12 || distance > 0.04 + 1e-14) return "failed";
    this.count++;
    for (const axis of ["x", "y", "z"] as const) {
      this.sum.headDeg[axis] += change[axis];
      this.sum.positionM[axis] += sample.positionM[axis];
      this.sum.leftEyeDeg[axis] += sample.leftEyeDeg[axis];
      this.sum.rightEyeDeg[axis] += sample.rightEyeDeg[axis];
    }
    if (this.count < 10 || nowMs - this.firstMs < 800) return "waiting";
    const pose = zeroPose();
    for (const axis of ["x", "y", "z"] as const) {
      pose.headDeg[axis] = head[axis] + this.sum.headDeg[axis] / this.count;
      pose.positionM[axis] = this.sum.positionM[axis] / this.count;
      pose.leftEyeDeg[axis] = this.sum.leftEyeDeg[axis] / this.count;
      pose.rightEyeDeg[axis] = this.sum.rightEyeDeg[axis] / this.count;
    }
    return validPose(pose) ? pose : "failed";
  }
}
