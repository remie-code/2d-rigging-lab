import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { createTemporaryDefaultInputProfile } from "./input-profile-defaults";
import { InputProfileStore } from "./input-profile-store";

describe("InputProfileStore", () => {
  it.each([false, true])("protects original bytes until a clean reload (partial=%s)", async partial => {
    const root = await mkdtemp(path.join(os.tmpdir(), "tracking-profile-recovery-"));
    const profileFilePath = path.join(root, "profiles.json");
    const profile = { ...createTemporaryDefaultInputProfile(), profileId: "saved" };
    const document = { schemaVersion: "runtime-player-input-profiles-v1", activeProfileId: "saved", profiles: [profile] };
    const raw = partial ? JSON.stringify({ ...document, profiles: [profile, {}] }) : "{";
    await writeFile(profileFilePath, raw);
    const store = new InputProfileStore({ profileFilePath });
    await expect(store.saveProfile(profile)).rejects.toThrow();
    await expect(store.setActiveProfileId("saved")).rejects.toThrow();
    expect(await store.retryRead()).toBeNull();
    expect(await readFile(profileFilePath, "utf8")).toBe(raw);
    await writeFile(profileFilePath, JSON.stringify(document));
    expect(await store.retryRead()).toMatchObject({ state: "loaded" });
    expect(await store.saveProfile(profile)).toMatchObject({ state: "loaded" });
  });

  it("uses the Runtime Player userData input profile path", async () => {
    const userDataPath = await mkdtemp(
      path.join(os.tmpdir(), "runtime-player-input-profiles-")
    );
    const store = new InputProfileStore({ userDataPath });

    expect(store.getProfileFilePath()).toBe(
      path.join(
        userDataPath,
        "input-profiles",
        "ifacialmocap",
        "profiles.json"
      )
    );

    await expect(store.getSnapshot()).resolves.toMatchObject({
      state: "missing",
      document: {
        profiles: []
      }
    });
  });

  it("persists a saved profile and activeProfileId", async () => {
    const userDataPath = await mkdtemp(
      path.join(os.tmpdir(), "runtime-player-input-profiles-")
    );
    const store = new InputProfileStore({ userDataPath });
    const profile = {
      ...createTemporaryDefaultInputProfile("2026-06-22T00:00:00.000Z"),
      profileId: "profile_remie_desk",
      displayName: "Remie / desk"
    };

    await store.saveProfile(profile);

    const written = JSON.parse(
      await readFile(store.getProfileFilePath(), "utf8")
    ) as unknown;

    expect(written).toMatchObject({
      schemaVersion: "runtime-player-input-profiles-v1",
      activeProfileId: "profile_remie_desk",
      profiles: [
        {
          profileId: "profile_remie_desk",
          displayName: "Remie / desk"
        }
      ]
    });
  });

  it("round-trips a saved profile with vowel calibration", async () => {
    const userDataPath = await mkdtemp(
      path.join(os.tmpdir(), "runtime-player-input-profiles-")
    );
    const store = new InputProfileStore({ userDataPath });
    const base = createTemporaryDefaultInputProfile("2026-07-06T00:00:00.000Z");
    const vowels = {
      samples: {
        neutral: { jawOpen: 0.05 },
        a: { jawOpen: 0.6, mouthLowerDown_L: 0.6, mouthLowerDown_R: 0.6 },
        i: { jawOpen: 0.11, mouthSmile_L: 0.12, mouthSmile_R: 0.12 },
        u: { jawOpen: 0.15, mouthFunnel: 0.46, mouthPucker: 0.4 },
        e: { jawOpen: 0.24 },
        o: { jawOpen: 0.27, mouthClose: 0.22 }
      },
      capturedAtIso: "2026-07-06T00:00:00.000Z",
      windowFrameCount: 8
    } as const;
    const profile = {
      ...base,
      profileId: "profile_vowels",
      displayName: "Vowels",
      calibration: { ...base.calibration, vowels }
    };

    await store.saveProfile(profile);

    const reloaded = new InputProfileStore({
      profileFilePath: store.getProfileFilePath()
    });
    const snapshot = await reloaded.getSnapshot();

    expect(snapshot.state).toBe("loaded");
    expect(snapshot.document.profiles[0]?.calibration.vowels).toEqual(vowels);
  });

  it("round-trips a saved profile without vowel calibration", async () => {
    const userDataPath = await mkdtemp(
      path.join(os.tmpdir(), "runtime-player-input-profiles-")
    );
    const store = new InputProfileStore({ userDataPath });
    const profile = {
      ...createTemporaryDefaultInputProfile("2026-07-06T00:00:00.000Z"),
      profileId: "profile_no_vowels",
      displayName: "No vowels"
    };

    await store.saveProfile(profile);

    const reloaded = new InputProfileStore({
      profileFilePath: store.getProfileFilePath()
    });
    const snapshot = await reloaded.getSnapshot();

    expect(snapshot.state).toBe("loaded");
    expect(snapshot.document.profiles[0]?.calibration.vowels).toBeUndefined();
  });

  it("falls back safely when the profile file contains corrupt JSON", async () => {
    const tempRoot = await mkdtemp(
      path.join(os.tmpdir(), "runtime-player-input-profiles-")
    );
    const profileFilePath = path.join(tempRoot, "profiles.json");
    await mkdir(path.dirname(profileFilePath), { recursive: true });
    await writeFile(profileFilePath, "{not-json", "utf8");
    const store = new InputProfileStore({ profileFilePath });

    const snapshot = await store.getSnapshot();

    expect(snapshot.state).toBe("read-failed");
    expect(snapshot.document.profiles).toEqual([]);
    expect(snapshot.warningMessages[0]).toContain("invalid JSON");
  });

  it("skips invalid profiles without throwing", async () => {
    const tempRoot = await mkdtemp(
      path.join(os.tmpdir(), "runtime-player-input-profiles-")
    );
    const profileFilePath = path.join(tempRoot, "profiles.json");
    await mkdir(path.dirname(profileFilePath), { recursive: true });
    await writeFile(
      profileFilePath,
      JSON.stringify({
        schemaVersion: "runtime-player-input-profiles-v1",
        activeProfileId: "missing",
        profiles: [
          {
            profileId: "bad",
            displayName: "Bad",
            source: "ifacialmocap",
            transport: "udp",
            createdAtIso: "2026-06-22T00:00:00.000Z",
            updatedAtIso: "2026-06-22T00:00:00.000Z",
            calibration: {}
          }
        ]
      }),
      "utf8"
    );
    const store = new InputProfileStore({ profileFilePath });

    const snapshot = await store.getSnapshot();

    expect(snapshot.state).toBe("loaded");
    expect(snapshot.document.profiles).toEqual([]);
    expect(snapshot.warningMessages).toEqual([
      "Input profile bad has invalid calibration data and was skipped.",
      "Active input profile missing was not found and was ignored."
    ]);
  });
});
