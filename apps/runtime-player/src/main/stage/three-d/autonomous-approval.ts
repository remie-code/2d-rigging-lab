import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import type { Stage3dMotionApproval } from "../../controllers/autonomous/control-channel/stage3d-motion-assets";
import type { ThreeDAutonomousCapabilities, ThreeDConfigure } from "./three-d-runtime";
import { isObject, type Message } from "./wire";

type Page = Stage3dMotionApproval & { readonly profileSha256?: string };
type Reference = Page["speech"][number];
// Unity reads and validates full clips on its render thread. Tiny references alone
// can fit the whole library in one packet but keep that thread busy past the ACK deadline.
const maxReferencesPerPage = 16;
const profileIssue = "Invalid or unavailable model calibration";
const profilePathIssue = "校正ファイルのパスが Unity の上限（259文字）を超えています。パスが短い場所で再試行してください。";

async function calibration(root: string, { sha256, modelId }: ThreeDConfigure) {
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error("Invalid 3D bundle hash");
  const file = join(root, "profiles", sha256 + ".json");
  try {
    if (!(await lstat(file)).isFile() || await realpath(file) !== file) return { profileIssue };
    const bytes = await readFile(file);
    const profile: unknown = JSON.parse(new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(bytes));
    if (!isObject(profile) || profile.version !== 1) return { profileIssue };
    if (profile.modelId !== modelId) return { profileIssue: "校正ファイルのモデル ID が選択したモデルと一致しません。" };
    if (profile.sha256 !== sha256) {
      return { profileIssue: "校正ファイルに記録されたバンドルの SHA-256 が選択したモデルと一致しません。" };
    }
    return {
      profileSha256: createHash("sha256").update(bytes).digest("hex"),
      // Windows Unity Mono counts UTF-16 code units. A long path alone does not imply a read failure.
      longPath: process.platform === "win32" && file.length >= 260
    };
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? {} : { profileIssue };
  }
}

export async function prepareApproval(approval: Stage3dMotionApproval, config: ThreeDConfigure) {
  if (!isAbsolute(approval.root)) throw new Error("Expected an absolute 3D motion root");
  // The user-data directory may itself be a junction. Unity rejects links below it.
  const root = join(await realpath(dirname(approval.root)), basename(approval.root));
  const profile = await calibration(root, config);
  const common = { root, ...(profile.profileSha256 && { profileSha256: profile.profileSha256 }) };
  const empty = () => ({ ...common, speech: [] as Reference[], neutral: [] as Reference[] });
  const pages: Page[] = [];
  let page = empty();
  // Leave room for the fixed envelope, session and the largest safe sequence.
  const budget = 64 * 1024 - 256 - Buffer.byteLength(JSON.stringify(page));
  let remaining = budget;
  for (const kind of ["speech", "neutral"] as const) {
    for (const reference of approval[kind]) {
      const cost = Buffer.byteLength(JSON.stringify(reference)) + 1;
      if (cost > budget) throw new Error("Oversize 3D motion approval");
      if (cost > remaining || page.speech.length + page.neutral.length >= maxReferencesPerPage) {
        pages.push(page);
        page = empty();
        remaining = budget;
      }
      page[kind].push(reference);
      remaining -= cost;
    }
  }
  pages.push(page);
  return { pages, issue: profile.profileIssue, longPath: profile.longPath };
}

function strings(value: unknown, approved?: readonly Reference[]): value is string[] {
  const ids = approved && new Set(approved.map(item => item.id));
  return Array.isArray(value) && new Set(value).size === value.length &&
    value.every(item => typeof item === "string" && item.length > 0 && (!ids || ids.has(item)));
}

export function parseCapabilities(message: Message, page: Page, final: boolean, longPath = false): ThreeDAutonomousCapabilities {
  const caps = message.capabilities;
  if (message.final !== final || !isObject(caps) ||
      !strings(caps.speechIds, page.speech) || !strings(caps.neutralIds, page.neutral) || !strings(caps.faceRoles) ||
      typeof caps.fingers !== "boolean" || typeof caps.sleeves !== "boolean" || typeof caps.gaze !== "boolean" ||
      typeof caps.legs !== "boolean" || typeof caps.chinRight !== "boolean" ||
      (caps.profileIssue !== undefined && typeof caps.profileIssue !== "string")) {
    throw new Error("Invalid 3D autonomous capabilities");
  }
  return {
    speechIds: caps.speechIds, neutralIds: caps.neutralIds, faceRoles: caps.faceRoles,
    fingers: caps.fingers, sleeves: caps.sleeves, gaze: caps.gaze, legs: caps.legs, chinRight: caps.chinRight,
    ...(caps.profileIssue !== undefined && { profileIssue: longPath ? profilePathIssue : profileIssue })
  };
}
