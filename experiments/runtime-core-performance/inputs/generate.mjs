import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { validateInput } from "./read.mjs";

// Node 24 strips types but Player's relative TypeScript imports omit extensions.
const player = new URL("../../../apps/runtime-player/", import.meta.url);
const hook = registerHooks({
  resolve(id, context, next) {
    return next(context.parentURL?.startsWith(player.href) && id.startsWith(".") ? id + ".ts" : id, context);
  }
});
const source = id => import(new URL("src/main/" + id + ".ts", player));
const { parseIFacialMocapFrame } = await source("controllers/tracking/input-adapters/ifacialmocap/ifacialmocap-frame-parser");
const { normalizeIFacialMocapParsedFrame } = await source("controllers/tracking/input-adapters/ifacialmocap/ifacialmocap-normalizer");
const { parseInputProfileDocument } = await source("controllers/tracking/input-profiles/input-profile-document-parser");
const { ModelMappingProfileStore } = await source("models/two-d/mapping/profiles/model-mapping-profile-store");
const { RuntimePlayerLiveMappingState } = await source("models/two-d/mapping/live-mapping-state");
const { RuntimePlayerBodyFollowState } = await source("models/two-d/mapping/body-follow-state");
const { RuntimePlayerVowelLipsyncState } = await source("controllers/tracking/vowel-lipsync-estimator");
const { createRuntimeParameterFrame } = await source("models/two-d/mapping/runtime-parameter-frame");
const { createDirectTargetCandidates } = await source("models/two-d/mapping/runtime-export-auto-mapping");
const { SpeechMotionPlayback } = await source("controllers/autonomous/control-channel/speech-motion-playback");
hook.deregister();

const json = path => JSON.parse(readFileSync(path, "utf8"));
const hash = object => createHash("sha256").update(JSON.stringify(object)).digest("hex");
const rigging = process.env.RIGGING_ROOT ?? "C:/workspace/remie/rigging";

function loadModel(directory, revision) {
  const manifest = json(join(rigging, directory, "runtime-export.json"));
  assert.equal(manifest.sourcePackage.packageRevision, revision);
  const model = json(join(rigging, directory, manifest.paths.model));
  return {
    artifacts: { manifest, model },
    summary: manifest.sourcePackage,
    loadedAtIso: manifest.createdAt
  };
}

function sequence(modelId, payload, settings, frames) {
  const ids = new Set(createDirectTargetCandidates(payload).map(target => target.parameterId));
  for (const frame of frames) {
    const keys = Object.keys(frame.parameterValues);
    assert(keys.length && keys.every(key => ids.has(key)), "Unexpected model input");
  }
  const config = { ...settings, initialization: "fresh-instance/default-variants/default-physics",
    modelSha256: hash(payload.artifacts) };
  return validateInput({ modelId, settingsId: hash(config), inputId: hash(frames), config, frames });
}

async function selfInput() {
  const payload = loadModel("second-rigging-6-sol/runtime-export", 2242);
  const userDataPath = join(process.env.APPDATA, "@private-2d-rigging-lab/runtime-player/slots/tracking-default");
  const parsed = parseInputProfileDocument(json(join(userDataPath, "input-profiles/ifacialmocap/profiles.json")));
  assert(parsed.ok && !parsed.warningMessages.length, "Invalid calibration profile");
  const inputProfile = parsed.document.profiles.find(p => p.profileId === parsed.document.activeProfileId);
  assert(inputProfile);
  const saved = await new ModelMappingProfileStore({ userDataPath }).loadProfile(payload);
  assert.equal(saved.state, "loaded");
  const mapping = new RuntimePlayerLiveMappingState({ nowMs: () => 0 });
  const status = mapping.setRuntimeExportPayload(payload, saved);
  assert.equal(status.profileStatus.kind, "restored");
  const slots = mapping.getSlots();
  const vowelLipsyncEnabled = mapping.isVowelLipsyncEnabled();
  const bodyFollowState = new RuntimePlayerBodyFollowState();
  const vowelLipsyncState = new RuntimePlayerVowelLipsyncState();
  const frames = [], segments = [], trackingChanges = [];
  let offset = 0, previous = 0, tracked = true;
  for (let i = 1; i <= 7; i++) {
    const recording = json(new URL("../../player-tracking-recorder/recordings/" + i + ".json", import.meta.url));
    assert.equal(recording.index, i - 1);
    segments.push({ firstFrame: frames.length, durationMs: recording.durationMs, sha256: hash(recording) });
    for (const packet of recording.frames) {
      const frameIndex = frames.length;
      const timestampMs = offset + packet.ms;
      const raw = Buffer.from(packet.raw, "base64").toString("utf8");
      const status = raw.match(/(?:^|\|)trackingStatus-([01])(?:\||$)/);
      assert(status);
      if (tracked !== (status[1] === "1")) {
        tracked = status[1] === "1";
        trackingChanges.push({ frameIndex, tracked });
      }
      const sequence = frameIndex + 1;
      const decoded = parseIFacialMocapFrame(raw, { timestampMs, sequence });
      const { trackingFrame } = normalizeIFacialMocapParsedFrame(decoded);
      const { parameterValues } = createRuntimeParameterFrame({
        runtimeExportPayload: payload, trackingFrame, sessionNeutral: null, inputProfile,
        slots, sequence, producedAtMs: timestampMs, vowelLipsyncEnabled, bodyFollowState, vowelLipsyncState
      });
      frames.push({ frameIndex, deltaTimeMs: frameIndex ? timestampMs - previous : 0, parameterValues });
      previous = timestampMs;
    }
    offset += recording.durationMs;
  }
  assert.equal(offset, 95000);
  assert.equal(frames.length, 5699);
  return sequence("self-r2242", payload, {
    source: "recorded-ifacialmocap", segments, trackingChanges, sessionNeutral: null,
    calibrationSha256: hash(inputProfile.calibration), mappingSha256: hash(slots), vowelLipsyncEnabled
  }, frames);
}

function chappyInput() {
  const payload = loadModel("astra-chan/exports/astra-chan-runtime", 844);
  const targets = createDirectTargetCandidates(payload);
  const base = Object.fromEntries(targets.map(t => [t.parameterId, t.default]));
  const asset = path => json(new URL("assets/" + path + ".json", player));
  const neutral = asset("neutral-motions/glance-game");
  const laughter = asset("speech-motions/shared-laughter").clips["shared-laughter-partner-v1"];
  const playback = new SpeechMotionPlayback();
  const frames = [];
  playback.parameters(0, base);
  playback.startNeutral(neutral, 0, targets);
  for (let frameIndex = 0; frameIndex <= 600; frameIndex++) {
    const now = frameIndex * 1000 / 60;
    if (frameIndex === 180) playback.start(laughter, now, targets);
    frames.push({ frameIndex, deltaTimeMs: frameIndex ? 1000 / 60 : 0,
      parameterValues: playback.parameters(now, base) });
  }
  assert(frames.some(f => f.parameterValues.param_shared_laughter > 0.5));
  return sequence("chappy-r844", payload, {
    source: "scripted-player-motion", fps: 60, events: [
      { frameIndex: 0, id: neutral.id, sha256: hash(neutral) },
      { frameIndex: 180, id: "shared-laughter-partner-v1", sha256: hash(laughter) }
    ]
  }, frames);
}

const run = process.argv[2];
assert(/^[a-z0-9_-]+$/i.test(run ?? ""), "Supply a new local run name");
const results = { self: await selfInput(), chappy: chappyInput() };
const local = fileURLToPath(new URL("./local/", import.meta.url));
mkdirSync(local, { recursive: true });
const directory = join(local, run);
mkdirSync(directory);
for (const [name, input] of Object.entries(results)) {
  writeFileSync(join(directory, name + ".json"), JSON.stringify(input), { flag: "wx" });
  console.log(input.modelId, input.frames.length, input.inputId, input.settingsId);
}
