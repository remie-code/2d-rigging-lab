import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { loadSpeechMotionSnapshot } from "./speech-motion-assets";
import { neutralMotionWeight } from "./neutral-motion-assets";
import type { Stage3dMotionCapabilities } from "./stage3d-motion-assets";

let root: string;
const diagnostics: string[] = [];
const speech = "stage3d-motions/speech";
const neutral = "stage3d-motions/neutral";
const binding = { version: 1, id: "wave", targets: { viewers: "hello", partner: "hello" } };
const performance = { version: 1, id: "wave", description: "Wave.", examples: ["Welcome!", "Bye!"] };
const flat = { ...binding, clips: { hello: { entry: "lead-in", durationMs: 100, fixed: { arm: 1 } } } };
const parameters = [{ parameterId: "arm", displayName: "Arm", min: 0, max: 1, default: 0 }];
const capabilities: Stage3dMotionCapabilities = {
  speechIds: ["hello"], neutralIds: ["look"], faceRoles: ["Blink"],
  fingers: false, legs: false, chinRight: false, gaze: false
};
const track = (target: string, value: number[]) => ({ target, keys: [{ timeMs: 0, value }] });
const rotation = track("rotation.Hand.R", [0, 0, 0, 1]);
const clip = {
  version: 1, id: "hello", kind: "speech", durationMs: 500,
  entry: { cueMs: 0, holdMs: 0, hipsMs: 320, trunkMs: 250, neckMs: 250, headMs: 200,
    faceMs: 100, fingersMs: 150, releaseMs: 250 },
  tracks: [rotation]
};
const pose = {
  ...clip, id: "look", kind: "sustained", description: "Watch", weight: 2, cooldownMs: 400,
  when: { attention: ["game"] }, multipliers: { focus: { focused: 3 } }
};

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "body-motion-catalog-"));
  diagnostics.length = 0;
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

async function write<T extends { id: string }>(directory: string, value: T, name = value.id) {
  await mkdir(join(root, directory), { recursive: true });
  await writeFile(join(root, directory, name + ".json"), JSON.stringify(value));
}

async function load() {
  const library = await loadSpeechMotionSnapshot(root, message => diagnostics.push(message));
  await library.archiveSettled;
  return library;
}

async function sharedMotion() {
  await write("performances", performance);
  await write("performance-bindings/3d", binding);
  await write(speech, clip);
}

it("adds a 2D body to a 3D performance without changing existing playback or historical definitions", async () => {
  await sharedMotion();
  const first = await load();
  expect(first.catalog.performances).toEqual({});
  const view = first.forThreeD(capabilities);
  expect(view.catalog.performances).toEqual({ wave: "Wave.\nWelcome!\nBye!" });
  expect(view.catalog.pairs).toHaveLength(2);
  expect(view.resolve("wave", "viewers")).toEqual({ clipId: "hello" });
  expect(view.resolve("wave", "game")).toEqual({ reason: "unproduced-pair" });
  expect(view.resolve("wave", "unknown")).toEqual({ reason: "unknown-attention-target" });
  expect(first.stage3d).toEqual({
    root: join(root, "stage3d-motions"),
    speech: [{ id: clip.id, sha256: createHash("sha256").update(JSON.stringify(clip)).digest("hex") }],
    neutral: []
  });
  const archive = view.catalog.definitionArchive!;
  const hash = archive.definitions.wave!.sha256;
  const original = await readFile(join(archive.directory, hash + ".json"), "utf8");
  expect(createHash("sha256").update(original).digest("hex")).toBe(hash);
  expect(JSON.parse(original)).toEqual({ performance, body: "3d", binding, clips: { hello: clip } });
  await write("performance-bindings/2d", flat);
  expect(first.forTwoD(parameters, []).catalog.pairs).toEqual([]);
  const second = await load();
  const attached = second.forTwoD(parameters, []);
  expect(attached.catalog.performances).toEqual(view.catalog.performances);
  expect(attached.resolve("wave", "partner")).toEqual({ clip: flat.clips.hello });
  expect(attached.catalog.definitionArchive!.definitions.wave!.sha256).not.toBe(hash);
  expect(second.forThreeD(capabilities).catalog).toEqual(view.catalog);
  expect(second.forTwoD([], []).catalog.pairs).toEqual([]);
  expect(second.forTwoD([], []).resolve("wave", "partner")).toEqual({ reason: "unsupported-performance" });
  await write(speech, { ...clip, durationMs: 700 });
  const edited = (await load()).forThreeD(capabilities);
  expect(edited.catalog.definitionArchive!.definitions.wave!.sha256).not.toBe(hash);
  expect(await readFile(join(archive.directory, hash + ".json"), "utf8")).toBe(original);
});

it("retains a 2D-only selection, excluding mismatched model ranges from the catalog and resolver", async () => {
  await write("performances", performance);
  await write("performance-bindings/2d", flat);
  const library = await load();
  expect(library.forThreeD(capabilities).catalog.pairs).toEqual([]);
  expect(library.forTwoD(parameters, []).catalog.pairs).toHaveLength(2);
  const view = library.forTwoD([{ ...parameters[0]!, max: 0.5 }], []);
  expect(view.catalog.performances).toEqual({});
  expect(view.catalog.definitionArchive!.definitions).toEqual({});
  expect(view.resolve("wave", "partner")).toEqual({ reason: "unsupported-performance" });
});

it("derives shared meanings from legacy nuances and isolates a conflicting meaning or duplicate binding", async () => {
  const legacy = { version: 2, id: "hello", description: "Hello", clips: flat.clips,
    nuances: { wave: { description: "Wave", targets: flat.targets } } };
  const key = "hello--wave";
  await write("speech-motions", legacy);
  await write("performance-bindings/3d", { ...binding, id: key });
  await write(speech, clip);
  const original = await load();
  expect(original.forThreeD(capabilities).catalog.performances).toEqual({ [key]: "Hello\nWave" });
  await write("performances", { version: 1, id: key, description: "Hello\nWave" });
  expect((await load()).catalog).toEqual(original.catalog);
  await write("performance-bindings/2d", { ...flat, id: key });
  const duplicate = await load();
  expect(duplicate.catalog.pairs).toEqual([]);
  expect(duplicate.forThreeD(capabilities).catalog.pairs).toHaveLength(2);
  expect(diagnostics.join("\n")).toContain("Duplicate 2D binding hello--wave");
  await write("performances", { ...performance, id: key });
  const conflict = await load();
  expect(conflict.forThreeD(capabilities).catalog.pairs).toEqual([]);
  expect(conflict.catalog.pairs).toEqual([]);
  expect(diagnostics.join("\n")).toContain("Conflicting performance hello--wave");
});

it("intersects the Unity allowlist and required capabilities, retaining independent pairs and neutral rules", async () => {
  await sharedMotion();
  await write("performance-bindings/3d", { ...binding, targets: { viewers: "hello", game: "missing", partner: "startle" } });
  await write(speech, { ...clip, id: "startle", tracks: [track("face.Startled", [1])] });
  await write(neutral, pose);
  const library = await load();
  const model = { ...capabilities, speechIds: ["hello", "startle", "missing"], faceRoles: ["Startled"] };
  const ready = library.forThreeD(model);
  expect(ready.catalog.pairs).toEqual([{ performanceId: "wave", attentionTargetId: "viewers", clipId: "hello" }]);
  expect(ready.resolve("wave", "partner")).toEqual({ reason: "unproduced-pair" });
  expect(ready.neutral).toEqual([pose]);
  expect(neutralMotionWeight(ready.neutral[0]!, { attention: "game", focus: "focused", participation: "neither" })).toBe(6);
  expect(library.forThreeD({ ...model, faceRoles: ["Startled", "MouthFlat"] }).catalog.pairs).toHaveLength(2);
  const denied = library.forThreeD({ ...model, speechIds: [], neutralIds: [] });
  expect(denied.catalog.pairs).toEqual([]);
  expect(denied.neutral).toEqual([]);
  expect(diagnostics.join("\n")).toContain("unavailable speech clip missing");
});

it("requires all non-optional controls, including fingers for hand contact and both legs for hip translation", async () => {
  await sharedMotion();
  const tracks = [
    track("finger.Index3.R", [0, 0, 0, 1]), track("contact.chinRight", [0.4]),
    track("position.Hips", [0.01, 0, 0]), track("gaze.xy", [-1, 1]), track("gaze.weight", [0.5]),
    track("face.WrySmile", [0.5])
  ];
  await write(speech, { ...clip, tracks, optionalTargets: ["face.WrySmile"] });
  const library = await load();
  const model = { ...capabilities, gaze: true, fingers: true, chinRight: true, legs: true };
  expect(library.forThreeD(model).catalog.pairs).toHaveLength(2);
  for (const field of ["gaze", "fingers", "chinRight", "legs"]) {
    expect(library.forThreeD({ ...model, [field]: false }).catalog.pairs, field).toEqual([]);
  }
});

it("rejects malformed files before approval, including collisions, invalid timing and unsupported controls", async () => {
  await sharedMotion();
  const bad = {
    version: { version: 2 }, kind: { kind: "temporary" }, extra: { typo: 1 },
    cue: { entry: { ...clip.entry, cueMs: 500 } }, duration: { durationMs: 0 }, empty: { tracks: [] },
    wrong: { tracks: [track("rotation.Toe", [0, 0, 0, 1])] }, duplicate: { tracks: [rotation, rotation] },
    gap: { tracks: [{ target: "face.Blink", keys: [] }] }, mouth: { tracks: [track("face.Mouth_A", [1])] },
    range: { tracks: [track("face.Blink", [-1])] }, size: { tracks: [track("gaze.xy", [1])] },
    unit: { tracks: [track("rotation.Neck", [0, 0, 0, 0.1])] },
    order: { tracks: [{ ...rotation, keys: [...rotation.keys, ...rotation.keys] }] },
    missing: { optionalTargets: ["face.EyeSmile"] }, mandatory: { optionalTargets: ["rotation.Hand.R"] }
  };
  for (const [id, patch] of Object.entries(bad)) await write(speech, { ...clip, ...patch, id });
  await write(speech, clip, "mismatched");
  await write(neutral, { ...pose, when: { attention: ["other"] } });
  await write(neutral, { ...pose, id: "bad-end", kind: "temporary", tracks: [track("face.Blink", [1])] });
  await write(neutral, { ...pose, id: "valid", kind: "temporary" });
  const library = await load();
  expect(library.stage3d.speech).toEqual([]);
  expect(library.stage3d.neutral.map(asset => asset.id)).toEqual(["valid"]);
  expect(library.forThreeD(capabilities).catalog.pairs).toEqual([]);
  const log = diagnostics.join("\n");
  for (const name of Object.keys(bad)) expect(log).toContain(name + ".json");
  expect(log).toContain("mismatched.json");
  expect(log).toContain("Duplicate stage3d-motions/speech motion id hello");
});

it("isolates malformed shared definitions, unknown targets and dangling body references", async () => {
  await sharedMotion();
  await write("performances", { ...performance, id: "invalid", examples: [""] });
  await write("performance-bindings/3d", { ...binding, id: "invalid" });
  await write("performance-bindings/3d", { ...binding, id: "orphan" });
  await write("performances", { ...performance, id: "other" });
  await write("performance-bindings/3d", { ...binding, id: "other", targets: { sky: "hello" } });
  await write("performance-bindings/2d", { ...flat, targets: { partner: "missing" } });
  const library = await load();
  expect(library.catalog.pairs).toEqual([]);
  expect(library.forThreeD(capabilities).catalog.performances).toEqual({ wave: "Wave.\nWelcome!\nBye!" });
  expect(diagnostics.join("\n")).toContain("invalid performance definition");
  expect(diagnostics.join("\n")).toContain("orphan.json: missing or conflicting performance");
  expect(diagnostics.join("\n")).toContain("invalid clip reference for target sky");
  expect(diagnostics.join("\n")).toContain("invalid clip reference for target partner");
});
