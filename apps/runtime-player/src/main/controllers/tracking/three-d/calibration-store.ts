import { createHash, randomUUID } from "node:crypto";
import { renameSync } from "node:fs";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import { validPose, type Pose } from "./observation";

/** Keep each input profile separate, without interpreting an ID as a filesystem path. */
export class CalibrationStore {
  private readonly file: string;
  private readonly profileId: string;

  constructor(userDataPath: string, profileId: string) {
    this.profileId = profileId;
    const key = createHash("sha256").update(profileId).digest("hex");
    this.file = path.join(userDataPath, "three-d-calibration", key + ".json");
  }

  async read(): Promise<Pose | null> {
    let contents: string;
    try {
      contents = await readFile(this.file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    const saved = JSON.parse(contents);
    if (saved?.version !== 1 || saved.profileId !== this.profileId || !validPose(saved.pose)) {
      throw new Error("Invalid 3D calibration");
    }
    return saved.pose;
  }

  async save(pose: Pose, isCurrent: () => boolean, commit: () => void): Promise<void> {
    const temporary = this.file + "." + randomUUID() + ".tmp";
    const contents = JSON.stringify({ version: 1, profileId: this.profileId, pose });
    await mkdir(path.dirname(this.file), { recursive: true });
    let installed = false;
    try {
      await writeFile(temporary, contents, { flag: "wx" });
      if (!isCurrent()) return;
      // No await between checking the active attempt, replacing the file and
      // publishing the same calibration. Reset or a new profile can cancel up to here.
      renameSync(temporary, this.file);
      installed = true;
      commit();
    } finally {
      if (!installed) await unlink(temporary).catch(() => {});
    }
  }
}
