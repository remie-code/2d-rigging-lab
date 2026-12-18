import { cp, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import glance from "./fixtures/neutral-motions/glance.json";
import settle from "./fixtures/neutral-motions/settle.json";
import { loadNeutralMotionSnapshot, neutralMotionWeight } from "./neutral-motion-assets";
import { loadSpeechMotionSnapshot, speechMotionModelIssue } from "./speech-motion-assets";

const fixtures = new URL("./fixtures/neutral-motions/", import.meta.url);
let profile: string;
let directory: string;
let diagnostics: string[];
const load = () => loadNeutralMotionSnapshot(profile, (message) => diagnostics.push(message));
const write = (file: string, value: unknown) => writeFile(join(directory, file), JSON.stringify(value));

beforeEach(async () => {
  profile = await mkdtemp(join(tmpdir(), "neutral-motion-"));
  directory = join(profile, "neutral-motions");
  diagnostics = [];
});
afterEach(async () => {
  await rm(profile, { recursive: true, force: true });
});

describe("external neutral motions", () => {
  it("uses only the selected profile and reflects additions, edits and deletions at the next load", async () => {
    await cp(fixtures, join(profile, "slots", "other", "neutral-motions"), { recursive: true });
    expect((await load()).motions).toEqual([]);
    expect(diagnostics.join("\n")).toContain(directory);
    expect(await readdir(profile)).toEqual(["slots"]);
    await cp(fixtures, directory, { recursive: true });
    const first = await load();
    expect(first.motions).toEqual([glance, settle]);
    const edited = { ...glance, weight: 0.3 };
    const added = { ...settle, id: "another", weight: 0 };
    await write("glance.json", edited);
    await write("another.JSON", added);
    await rm(join(directory, "settle.json"));
    expect((await load()).motions).toEqual([added, edited]);
    expect(first.motions).toEqual([glance, settle]);
    await rm(join(directory, "glance.json"));
    await rm(join(directory, "another.JSON"));
    expect((await load()).motions).toEqual([]);
    expect(await readdir(directory)).toEqual([]);
  });

  it("combines independent conditions and state multipliers without making a selection", async () => {
    await cp(fixtures, directory, { recursive: true });
    const { motions } = await load();
    const temporary = motions.find((item) => item.mode === "temporary")!;
    const sustained = motions.find((item) => item.mode === "sustained")!;
    const neutral = { attention: "none", focus: "normal", participation: "neither" } as const;
    const listening = { attention: "partner", focus: "focused", participation: "listening" } as const;
    expect(neutralMotionWeight(sustained, neutral)).toBe(2);
    expect(neutralMotionWeight(sustained, listening)).toBe(2 * 2 * 0.25 * 1.5);
    expect(neutralMotionWeight(sustained, { ...listening, attention: "game" })).toBe(0);
    expect(neutralMotionWeight(sustained, { ...listening, participation: "speaking" })).toBe(0);
    expect(neutralMotionWeight(temporary, neutral)).toBe(1);
    expect(neutralMotionWeight(temporary, listening)).toBe(0);
    expect(neutralMotionWeight(temporary, { ...listening, focus: "relaxed" })).toBe(2);
  });

  it("isolates malformed JSON, duplicate IDs including invalid owners, and unrelated files", async () => {
    await cp(fixtures, directory, { recursive: true });
    await write("duplicate.json", { ...glance, weight: -1 });
    await write("also.json", { ...settle, id: "colliding" });
    await write("other.json", { ...glance, id: "colliding" });
    await writeFile(join(directory, "broken.json"), "{");
    await write("skip.txt", settle);
    await cp(fixtures, join(directory, "skip.json"), { recursive: true });
    expect((await load()).motions).toEqual([settle]);
    const log = diagnostics.join("\n");
    expect(log).toContain("Duplicate neutral motion id test-glance:");
    expect(log).toContain("Duplicate neutral motion id colliding:");
    expect(log).toContain("duplicate.json: invalid weight");
    expect(log).toContain(join(directory, "broken.json"));
    expect(log).not.toContain("skip.txt");
    expect(log).not.toContain("skip.json");
  });

  it("rejects bad headers, control references, timing, weights, conditions and stage values per file", async () => {
    await mkdir(directory);
    const clip = glance.clip;
    const invalid = {
      version: { version: 2 }, unknown: { extra: true }, description: { description: " " },
      reserved: { id: "none" }, unsafe: { id: "constructor" }, invalid: { id: "../glance" },
      mode: { mode: "once" }, negative: { weight: -0.1 }, type: { weight: "2" }, high: { weight: 1e100 },
      fraction: { cooldownMs: 0.5 }, cooldown: { cooldownMs: -1 }, missing: { cooldownMs: undefined },
      empty: { when: {} }, axis: { when: { mood: ["game"] } }, list: { when: { focus: [] } },
      duplicate: { when: { attention: ["game", "game"] } }, state: { when: { participation: ["idle"] } },
      badValue: { multipliers: { focus: { idle: 2 } } }, badFactor: { multipliers: { attention: { game: -2 } } },
      badAxis: { multipliers: { constructor: { partner: 2 } } }, noFactor: { multipliers: { focus: {} } },
      axes: { axes: { param_face_angle_y: "fixed" } }, missingAxis: { axes: { param_other: "target" } },
      fixedAxis: { clip: { ...clip, fixed: { param_test: 1 } }, axes: { param_test: "target" } },
      stage: { stageAxes: { y: "relative" } }, wrongMap: { axes: { scale: "target" } },
      scale: { clip: { ...clip, stage: { scale: [[0, 0]] } } },
      conflict: { clip: { ...clip, fixed: { param_face_angle_y: 0 } } },
      timing: { clip: { ...clip, durationMs: 300 } }, hold: { clip: { ...clip, hold: { ms: 1, untilSpeechEnd: true } } }
    };
    await Promise.all(Object.entries(invalid).map(([name, patch]) =>
      write(name + ".json", { ...glance, id: name, ...patch })));
    const minimal = {
      version: 1, id: "valid", description: "Fixed", mode: "temporary", weight: 1, cooldownMs: 0,
      clip: { entry: "lead-in", durationMs: 80, fixed: { param_test: 0.2 }, hold: { ms: 30 } }
    };
    await write("valid.json", minimal);
    expect((await load()).motions).toEqual([minimal]);
    for (const name of Object.keys(invalid)) {
      expect(diagnostics.some((line) => line.startsWith(join(directory, name + ".json") + ":")), name).toBe(true);
    }
  });

  it("keeps speech assets separate and applies their model and lip sync checks to neutral clips", async () => {
    await cp(fixtures, directory, { recursive: true });
    await cp(new URL("../../../../../assets/speech-motions/", import.meta.url), join(profile, "speech-motions"), { recursive: true });
    const speech = await loadSpeechMotionSnapshot(profile, (line) => diagnostics.push(line));
    await speech.archiveSettled;
    expect(speech.catalog.performances).toHaveProperty("receive");
    expect(speech.catalog.performances).not.toHaveProperty(glance.id);
    const { motions } = await load();
    expect(motions).toEqual([glance, settle]);
    const clip = motions[0]!.clip;
    const eye = { parameterId: "param_eyeball_y", displayName: "Eye", min: -1, max: 1, default: 0 };
    const face = { ...eye, parameterId: "param_face_angle_y", max: 30 };
    expect(speechMotionModelIssue(clip, [eye, face], [])).toBeNull();
    expect(speechMotionModelIssue(clip, null, null)).toContain("No model");
    expect(speechMotionModelIssue(clip, [eye], [])).toContain("Missing writable");
    expect(speechMotionModelIssue(clip, [{ ...eye, max: 0.1 }, face], [])).toContain("insufficient range");
    expect(speechMotionModelIssue({ ...clip, defaults: { param_eyeball_y: 1 } }, [eye, face], []))
      .toContain("requires default");
    expect(speechMotionModelIssue(clip, [eye, face], [{
      slotId: "mouth-open", group: "mouth", label: "Mouth", target: eye, enabled: true, invert: false,
      strength: 1, status: "mapped", warningMessages: []
    }])).toContain("reserved for lip sync");
  });
});
