import { randomUUID } from "node:crypto";
import { renameSync } from "node:fs";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  createEmptyInputProfileDocument,
  type InputProfile,
  type InputProfileDocument
} from "./input-profile-document";
import { parseInputProfileDocument } from "./input-profile-document-parser";

export type InputProfileStoreLoadState =
  | "missing"
  | "loaded"
  | "read-failed";

export type InputProfileStoreSnapshot = {
  readonly document: InputProfileDocument;
  readonly state: InputProfileStoreLoadState;
  readonly warningMessages: readonly string[];
};

export type InputProfileStoreOptions = {
  readonly userDataPath?: string;
  readonly profileFilePath?: string;
};

export class InputProfileStore {
  private readonly profileFilePath: string;
  private snapshot: InputProfileStoreSnapshot | null = null;
  private initialRead?: Promise<InputProfileStoreSnapshot>;
  private retrying = false;

  constructor(options: InputProfileStoreOptions) {
    if (options.profileFilePath !== undefined) {
      this.profileFilePath = options.profileFilePath;
      return;
    }

    if (options.userDataPath === undefined) {
      throw new Error("InputProfileStore requires userDataPath or profileFilePath.");
    }

    this.profileFilePath = path.join(
      options.userDataPath,
      "input-profiles",
      "ifacialmocap",
      "profiles.json"
    );
  }

  getProfileFilePath(): string {
    return this.profileFilePath;
  }

  getCachedSnapshot(): InputProfileStoreSnapshot | null {
    return this.snapshot;
  }

  needsRecovery(): boolean {
    return this.snapshot !== null &&
      (this.snapshot.state === "read-failed" || this.snapshot.warningMessages.length > 0);
  }

  async retryRead(): Promise<InputProfileStoreSnapshot | null> {
    if (!this.needsRecovery() || this.retrying) return null;
    this.retrying = true;
    try {
      const next = await this.readSnapshot();
      if (next.state === "read-failed" || next.warningMessages.length) return null;
      this.snapshot = next;
      return next;
    } finally {
      this.retrying = false;
    }
  }

  async getSnapshot(): Promise<InputProfileStoreSnapshot> {
    if (this.snapshot !== null) {
      return this.snapshot;
    }

    // Startup IPC and Stage binding may both need the initial profile. A
    // second, slower read must never replace a selection made after the first.
    this.initialRead ??= this.readSnapshot().then(snapshot => this.snapshot = snapshot);
    return this.initialRead;
  }

  async saveProfile(
    profile: InputProfile,
    isCurrent: () => boolean = () => true
  ): Promise<InputProfileStoreSnapshot> {
    const current = await this.getSnapshot();
    const legacyVowels = profile.calibration.legacyVowels ?? current.document.profiles
      .find(existing => existing.profileId === profile.profileId)?.calibration.legacyVowels;
    const profiles = [
      ...current.document.profiles.filter(
        (existingProfile) => existingProfile.profileId !== profile.profileId
      ),
      {
        ...profile,
        calibration: {
          ...profile.calibration,
          ...(legacyVowels === undefined ? {} : { legacyVowels }),
          ...(profile.calibration.vowels === undefined ? {} : { vowelReferenceVersion: 2 as const })
        }
      }
    ];
    const document: InputProfileDocument = {
      schemaVersion: current.document.schemaVersion,
      activeProfileId: profile.profileId,
      profiles
    };

    return this.writeDocument(document, isCurrent);
  }

  async setActiveProfileId(
    profileId: string,
    isCurrent: () => boolean = () => true
  ): Promise<InputProfileStoreSnapshot> {
    const current = await this.getSnapshot();
    const matchingProfile = current.document.profiles.find(
      (profile) => profile.profileId === profileId
    );

    if (matchingProfile === undefined) {
      throw new Error(`Input profile ${profileId} was not found.`);
    }

    const document: InputProfileDocument = {
      schemaVersion: current.document.schemaVersion,
      activeProfileId: profileId,
      profiles: current.document.profiles
    };

    return this.writeDocument(document, isCurrent);
  }

  private async readSnapshot(): Promise<InputProfileStoreSnapshot> {
    let fileText: string;

    try {
      fileText = await readFile(this.profileFilePath, "utf8");
    } catch (error) {
      if (isNodeErrorCode(error, "ENOENT")) {
        return {
          document: createEmptyInputProfileDocument(),
          state: "missing",
          warningMessages: []
        };
      }

      return {
        document: createEmptyInputProfileDocument(),
        state: "read-failed",
        warningMessages: [
          `Input profile file could not be read: ${toErrorMessage(error)}`
        ]
      };
    }

    let parsedJson: unknown;

    try {
      parsedJson = JSON.parse(fileText);
    } catch (error) {
      return {
        document: createEmptyInputProfileDocument(),
        state: "read-failed",
        warningMessages: [
          `Input profile file contains invalid JSON: ${toErrorMessage(error)}`
        ]
      };
    }

    const parsedDocument = parseInputProfileDocument(parsedJson);

    if (!parsedDocument.ok) {
      return {
        document: createEmptyInputProfileDocument(),
        state: "read-failed",
        warningMessages: parsedDocument.warningMessages
      };
    }

    return {
      document: parsedDocument.document,
      state: "loaded",
      warningMessages: parsedDocument.warningMessages
    };
  }

  private async writeDocument(
    document: InputProfileDocument,
    isCurrent: () => boolean
  ): Promise<InputProfileStoreSnapshot> {
    if (this.needsRecovery()) {
      throw new Error("入力プロファイルに読み込めない項目があります。ファイルを確認して再取得してください。");
    }
    await mkdir(path.dirname(this.profileFilePath), { recursive: true });
    const temporary = this.profileFilePath + "." + randomUUID() + ".tmp";
    let installed = false;
    try {
      await writeFile(temporary, JSON.stringify(document, null, 2) + "\n", { flag: "wx" });
      // Both saving a calibration and choosing a profile change activeProfileId.
      // Check ownership immediately before replacing the file and cache together.
      if (!isCurrent()) return this.getSnapshot();
      renameSync(temporary, this.profileFilePath);
      installed = true;
      this.snapshot = { document, state: "loaded", warningMessages: [] };
      return this.snapshot;
    } finally {
      if (!installed) await unlink(temporary).catch(() => {});
    }
  }
}

function isNodeErrorCode(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === code
  );
}

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
