import { cp, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createControlChannelServerHello } from "./controllers/autonomous/control-channel/channel-protocol-messages";
import { dispatchControlChannelRequest } from "./controllers/autonomous/control-channel/channel-request-dispatch";
import { loadSpeechMotionSnapshot, type MotionClip } from "./controllers/autonomous/control-channel/speech-motion-assets";

type Meaning = { description: string; targets: Record<string, string> };
type LegacyAsset = { id: string; description: string; clips: Record<string, MotionClip> } & (
  | ({ version: 1 } & Meaning)
  | { version: 2; nuances: Record<string, Meaning> }
);

// Read the old files directly so a change to the common catalog cannot change both sides.
async function legacySelections(directory: string) {
  const selections = new Map<string, Meaning & { clips: LegacyAsset["clips"] }>();
  for (const name of await readdir(directory)) {
    const asset: LegacyAsset = JSON.parse(await readFile(join(directory, name), "utf8"));
    if (asset.version === 1) {
      selections.set(asset.id, asset);
    } else {
      for (const [id, nuance] of Object.entries(asset.nuances)) {
        selections.set(asset.id + "--" + id, {
          description: asset.description + "\n" + nuance.description,
          targets: nuance.targets, clips: asset.clips
        });
      }
    }
  }
  return selections;
}

const parameterIds = [
  "eyeball_x", "eyeball_y", "face_angle_x", "face_angle_y", "face_angle_z", "body_angle_x",
  "body_angle_z", "startled", "brow_left_y", "brow_right_y", "eye_left_open", "eye_right_open",
  "shared_laughter", "wry_smile"
].map(name => "param_" + name);

it("keeps legacy 2D hello and revisionless motion requests in sync for full and reduced models", async () => {
  const root = await mkdtemp(join(tmpdir(), "chappy-legacy-"));
  try {
    const directory = join(root, "speech-motions");
    await cp(new URL("../../assets/speech-motions", import.meta.url), directory, { recursive: true });
    const selections = await legacySelections(directory);
    expect(selections.size).toBe(44);
    const startup = await loadSpeechMotionSnapshot(root, () => {});
    await startup.archiveSettled;
    for (const missing of [null, "param_startled", "param_wry_smile"]) {
      const parameters = parameterIds.filter(id => id !== missing).map(parameterId => ({
        parameterId, displayName: parameterId, min: -100, max: 100,
        default: parameterId.endsWith("_open") ? 1 : 0
      }));
      const snapshot = startup.forTwoD(parameters, []);
      const hello = createControlChannelServerHello(snapshot.catalog);
      const advertised = hello.payload.speechMotions!;
      const performances: Record<string, string> = {};
      const pairs = [];
      for (const [performanceId, selection] of selections) {
        for (const attentionTargetId of ["partner", "game", "viewers"]) {
          const clipId = selection.targets[attentionTargetId];
          const clip = clipId ? selection.clips[clipId] : undefined;
          const available = clip && (!missing || !(missing in (clip.tracks ?? {}) || missing in (clip.fixed ?? {})));
          const id = [missing ?? "full", performanceId, attentionTargetId].join("/");
          const result = dispatchControlChannelRequest({
            text: JSON.stringify({ v: 1, id, kind: "intent.motion",
              payload: { op: "play", generation: 1, sectionIndex: 0, performanceId, attentionTargetId } }),
            accepting: true, receivedAtMs: 0, defaultWindowMs: 400,
            getCurrentSlots: () => [], getMotionParameters: () => parameters, speechMotionSnapshot: snapshot
          });
          if (available) {
            performances[performanceId] = selection.description;
            pairs.push({ performanceId, attentionTargetId, clipId });
            expect(result, id).toMatchObject({ kind: "reply", reply: { replyTo: id, result: "accepted" } });
            if (result.kind !== "reply" || !result.motion || !("clip" in result.motion)) throw new Error(id);
            expect(result.motion.clip, id).toEqual(clip);
          } else {
            expect(result, id).toMatchObject({ kind: "reply", reply: { replyTo: id, result: "rejected" } });
            expect(result, id).not.toHaveProperty("motion");
            expect(snapshot.resolve(performanceId, attentionTargetId), id).toHaveProperty("reason");
          }
        }
      }
      if (!missing) expect(pairs).toHaveLength(63);
      else expect(pairs.length).toBeLessThan(63);
      expect(advertised.performances).toEqual(performances);
      expect(Object.keys(advertised.attentionTargets).sort()).toEqual(["game", "partner", "viewers"]);
      const original = startup.catalog.definitionArchive!.definitions;
      expect(advertised.definitionArchive!.definitions).toEqual(
        Object.fromEntries(Object.keys(performances).map(id => [id, original[id]]))
      );
      expect(advertised.pairs).toHaveLength(pairs.length);
      expect(advertised.pairs).toEqual(expect.arrayContaining(pairs));
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
