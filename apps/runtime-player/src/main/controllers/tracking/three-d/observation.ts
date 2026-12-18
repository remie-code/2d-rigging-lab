import type { ThreeDInputSample } from "../../../stage/three-d/three-d-runtime";

export type Pose = Pick<ThreeDInputSample, "headDeg" | "positionM" | "leftEyeDeg" | "rightEyeDeg">;
export type Vector = Pose["headDeg"];
export type Observation = Pose & Pick<ThreeDInputSample, "tracked" | "weights">;

const requiredWeights = [
  "jawOpen", "mouthFunnel", "mouthPucker", "mouthClose",
  ...["eyeBlink", "mouthSmile", "mouthStretch", "mouthLowerDown", "mouthUpperUp"]
    .flatMap(name => [name + "_L", name + "_R"])
];

function validVector(value: unknown, limit: number): value is Vector {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 3) return false;
  const { x, y, z } = value as Vector;
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)
    && x * x + y * y + z * z < limit * limit;
}

export function validPose(value: unknown): value is Pose {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 4) return false;
  const pose = value as Pose;
  return validVector(pose.headDeg, 720) && validVector(pose.positionM, 10)
    && validVector(pose.leftEyeDeg, 720) && validVector(pose.rightEyeDeg, 720);
}

function decimal(text: string): number {
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text) ? Number(text) : NaN;
}

/** Decode the original UDP packet independently of the tolerant 2D diagnostics parser. */
export function parseObservation(raw: string): Observation | null {
  if (!raw || raw.length > 4096 || /[^!-~]/.test(raw)) return null;
  let version = false;
  let tracked: boolean | undefined;
  const pose: Partial<Pose> = {};
  const weights = new Map<string, number>();
  for (const field of raw.replace(/^\||\|$/g, "").split("|")) {
    if (field === "sendDataVersion=v2" && !version) {
      version = true;
      continue;
    }
    const hash = field.indexOf("#");
    if (hash >= 0) {
      const key = field.slice(0, hash);
      const numbers = field.slice(hash + 1).split(",").map(decimal);
      const [x, y, z, px, py, pz] = numbers;
      if (x === undefined || y === undefined || z === undefined) return null;
      if (key === "head" || key === "=head") {
        if (pose.headDeg || numbers.length !== 6 || px === undefined || py === undefined || pz === undefined) return null;
        pose.headDeg = { x, y, z };
        pose.positionM = { x: px, y: py, z: pz };
      } else if (key === "leftEye" || key === "rightEye") {
        const eye = key === "leftEye" ? "leftEyeDeg" : "rightEyeDeg";
        if (pose[eye] || numbers.length !== 3) return null;
        pose[eye] = { x, y, z };
      } else return null;
      continue;
    }
    const match = /^([A-Za-z0-9_]{1,64})[-&](.+)$/.exec(field);
    if (!match) return null;
    const name = match[1]!;
    const text = match[2]!;
    if (name === "trackingStatus") {
      if (tracked !== undefined || (text !== "0" && text !== "1")) return null;
      tracked = text === "1";
      continue;
    }
    const value = decimal(text);
    if (!Number.isFinite(value) || value < 0 || value > 100 || weights.has(name) || weights.size >= 256) return null;
    weights.set(name, value / 100);
  }
  if (tracked === undefined || !validPose(pose) || !requiredWeights.every(name => weights.has(name))) return null;
  return { ...pose, tracked, weights: Array.from(weights, ([name, value]) => ({ name, value })) };
}
