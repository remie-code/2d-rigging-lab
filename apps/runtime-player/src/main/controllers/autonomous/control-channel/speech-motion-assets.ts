import type { RuntimePlayerMappingSlot, RuntimePlayerMappingTarget } from "../../../../preload/model-mapping-bridge-contract";
import { description, fields, id, loadMotionAssetFiles, record } from "./motion-asset-files";
import { createMotionDefinitionArchive, type DefinitionArchiveEntry } from "./motion-definition-archive";
import {
  loadStage3dMotionAssets, playableStage3dMotion,
  type Stage3dMotionApproval, type Stage3dMotionCapabilities, type Stage3dNeutralMotion
} from "./stage3d-motion-assets";
import { speechMotionModelIssue, validateMotionClip, type MotionClip } from "./two-d-motion-clip";

export {
  speechMotionModelIssue, speechMotionStageRanges, validateMotionClip,
  type MotionClip, type MotionStageChannel, type MotionTrack
} from "./two-d-motion-clip";

const attentionTargets = Object.freeze({
  "partner": "相方（キャラ右・画面左）",
  "game": "ゲーム画面（正面）",
  "viewers": "視聴者（上）"
});
type Target = keyof typeof attentionTargets;
type MotionCandidate = {
  readonly description: string;
  readonly targets: Readonly<Partial<Record<Target, string>>>;
  readonly clips: Readonly<Record<string, MotionClip>>;
};
type MotionAsset = {
  readonly definition: Record<string, unknown>;
  readonly candidates: ReadonlyMap<string, MotionCandidate>;
};
export type SpeechMotionCatalog = {
  readonly performances: Readonly<Record<string, string>>;
  readonly attentionTargets: Readonly<Record<string, string>>;
  readonly pairs: readonly {
    readonly performanceId: string;
    readonly attentionTargetId: string;
    readonly clipId?: string;
  }[];
  readonly definitionArchive?: {
    readonly directory: string;
    readonly definitions: Readonly<Record<string, Readonly<DefinitionArchiveEntry>>>;
  };
};
type Snapshot<T> = {
  readonly catalog: SpeechMotionCatalog;
  readonly archiveSettled: Promise<void>;
  resolve(performanceId: string, attentionTargetId: string): T | { reason: string };
};
export type SpeechMotionSnapshot = Snapshot<{ clip: MotionClip }>;
export type Stage3dSpeechMotionSnapshot = Snapshot<{ clipId: string }> & {
  readonly neutral: readonly Stage3dNeutralMotion[];
  durationMs(clipId: string): number;
};

/** The default view is the original, model-independent 2D distribution. */
export type SpeechMotionLibrary = SpeechMotionSnapshot & {
  readonly stage3d: Stage3dMotionApproval;
  forTwoD(parameters: readonly RuntimePlayerMappingTarget[], slots: readonly RuntimePlayerMappingSlot[]): SpeechMotionSnapshot;
  forThreeD(capabilities: Stage3dMotionCapabilities): Stage3dSpeechMotionSnapshot;
};

function validateTargets(
  targets: unknown, clips?: Record<string, unknown>, used?: Set<string>
): asserts targets is MotionCandidate["targets"] {
  if (!record(targets) || Object.keys(targets).length === 0) throw new Error("invalid targets");
  for (const [target, clip] of Object.entries(targets)) {
    if (!Object.hasOwn(attentionTargets, target) || !id(clip) || (clips && !Object.hasOwn(clips, clip))) {
      throw new Error(`invalid clip reference for target ${target}`);
    }
    used?.add(clip);
  }
}

function parseLegacyAsset(value: unknown): MotionAsset {
  if (!record(value) || !id(value.id) || value.id === "none" ||
      !description(value.description) || !record(value.clips)) {
    throw new Error("invalid asset id, description or clips");
  }
  const candidates = new Map<string, MotionCandidate>();
  const clips = value.clips as MotionCandidate["clips"];
  const used = new Set<string>();
  if (value.version === 1 && fields(value, "version id description targets clips")) {
    validateTargets(value.targets, clips, used);
    candidates.set(value.id, { description: value.description, targets: value.targets, clips });
  } else if (value.version === 2 && fields(value, "version id description nuances clips")) {
    if (!record(value.nuances) || Object.keys(value.nuances).length === 0) throw new Error("invalid nuances");
    for (const [nuanceId, nuance] of Object.entries(value.nuances)) {
      const selectionId = `${value.id}--${nuanceId}`;
      if (!id(nuanceId) || !id(selectionId) || !fields(nuance, "description targets") ||
          !description(nuance.description)) throw new Error(`invalid nuance ${nuanceId}`);
      const combinedDescription = `${value.description}\n${nuance.description}`;
      if (!description(combinedDescription)) throw new Error(`invalid combined description for ${selectionId}`);
      validateTargets(nuance.targets, clips, used);
      candidates.set(selectionId, { description: combinedDescription, targets: nuance.targets, clips });
    }
  } else {
    throw new Error("invalid asset version or fields");
  }
  for (const [name, clip] of Object.entries(value.clips)) {
    if (!used.has(name)) throw new Error(`unreferenced clip ${name}`);
    validateMotionClip(clip, name);
  }
  return { definition: value, candidates };
}

function parsePerformance(value: unknown) {
  if (!fields(value, "version id description examples") || value.version !== 1 || !description(value.description) ||
      (value.examples !== undefined && (!Array.isArray(value.examples) || !value.examples.every(description)))) {
    throw new Error("invalid performance definition");
  }
  const text = [value.description, ...(value.examples ?? [])].join("\n");
  if (!description(text)) throw new Error("combined description too long");
  return { definition: value, text };
}

function parseTwoDBinding(value: unknown) {
  if (!fields(value, "version id targets clips") || value.version !== 1 || !record(value.clips)) {
    throw new Error("invalid 2D binding");
  }
  const used = new Set<string>();
  validateTargets(value.targets, value.clips, used);
  for (const [name, clip] of Object.entries(value.clips)) {
    if (!used.has(name)) throw new Error(`unreferenced clip ${name}`);
    validateMotionClip(clip, name);
  }
  return { targets: value.targets, clips: value.clips as MotionCandidate["clips"], definition: value };
}

function parseThreeDBinding(value: unknown) {
  if (!fields(value, "version id targets") || value.version !== 1) throw new Error("invalid 3D binding");
  validateTargets(value.targets);
  return { targets: value.targets, definition: value };
}

type Candidate = {
  readonly description: string;
  readonly targets: MotionCandidate["targets"];
  readonly archive: DefinitionArchiveEntry;
};

// Filter once when attaching the body. The catalog and resolver then share the exact same pairs.
function snapshot<C extends Candidate, T extends object>(
  candidates: ReadonlyMap<string, C>, directory: string, archiveSettled: Promise<void>,
  resolveClip: (candidate: C, clipId: string) => T | null
): Snapshot<T> {
  const selections = new Map<string, Map<string, T>>();
  const pairs: SpeechMotionCatalog["pairs"][number][] = [];
  const descriptions = new Map<string, string>();
  const definitions = new Map<string, DefinitionArchiveEntry>();
  for (const [performanceId, candidate] of candidates) {
    const targets = new Map<string, T>();
    for (const [attentionTargetId, clipId] of Object.entries(candidate.targets)) {
      const resolved = resolveClip(candidate, clipId);
      if (!resolved) continue;
      pairs.push(Object.freeze({ performanceId, attentionTargetId, clipId }));
      targets.set(attentionTargetId, Object.freeze(resolved));
    }
    if (!targets.size) continue;
    selections.set(performanceId, targets);
    descriptions.set(performanceId, candidate.description);
    definitions.set(performanceId, candidate.archive);
  }
  const catalog = Object.freeze({
    performances: Object.freeze(Object.fromEntries(descriptions)),
    attentionTargets: selections.size ? attentionTargets : Object.freeze({}),
    pairs: Object.freeze(pairs)
  });
  return {
    archiveSettled,
    get catalog() {
      return {
        ...catalog,
        definitionArchive: {
          directory,
          definitions: Object.fromEntries(Array.from(definitions, ([key, entry]) => [key, { ...entry }]))
        }
      };
    },
    resolve(performanceId, attentionTargetId) {
      const targets = selections.get(performanceId);
      if (!targets) return { reason: "unsupported-performance" };
      if (!Object.hasOwn(attentionTargets, attentionTargetId)) return { reason: "unknown-attention-target" };
      return targets.get(attentionTargetId) ?? { reason: "unproduced-pair" };
    }
  };
}

function uniqueLegacyAssets(uniqueSources: ReadonlyMap<string, MotionAsset>, report: (message: string) => void) {
  const owners = new Map<string, string[]>();
  for (const [parentId, asset] of uniqueSources) {
    for (const selectionId of asset.candidates.keys()) {
      const parents = owners.get(selectionId) ?? [];
      parents.push(parentId);
      owners.set(selectionId, parents);
    }
  }
  const conflictingParents = new Set<string>();
  for (const [selectionId, parents] of owners) {
    if (parents.length > 1) {
      report(`Duplicate speech motion selection id ${selectionId}: ${parents.join(", ")}`);
      for (const parentId of parents) conflictingParents.add(parentId);
    }
  }
  return Array.from(uniqueSources).filter(([parentId]) => !conflictingParents.has(parentId));
}

export async function loadSpeechMotionSnapshot(
  userData: string, report: (message: string) => void
): Promise<SpeechMotionLibrary> {
  const [legacy, shared, twoD, threeD, motions] = await Promise.all([
    loadMotionAssetFiles(userData, "speech", parseLegacyAsset, report),
    loadMotionAssetFiles(userData, "performances", parsePerformance, report),
    loadMotionAssetFiles(userData, "performance-bindings/2d", parseTwoDBinding, report),
    loadMotionAssetFiles(userData, "performance-bindings/3d", parseThreeDBinding, report),
    loadStage3dMotionAssets(userData, report)
  ]);
  const archive = createMotionDefinitionArchive(userData, report);
  const meanings = new Map(shared);
  const flat = new Map<string, Candidate & Pick<MotionCandidate, "clips">>();
  const spatial = new Map<string, Candidate>();
  const duplicate = new Set<string>();
  for (const [parentId, asset] of uniqueLegacyAssets(legacy, report)) {
    // Preserve the original parent bytes and one shared archive entry for all of its nuances.
    const entry = archive.save(parentId, asset.definition);
    for (const [key, candidate] of asset.candidates) {
      const existing = shared.get(key);
      if (existing && existing.text !== candidate.description) {
        report(`Conflicting performance ${key}: performances/${key}.json and speech-motions (${parentId})`);
        meanings.delete(key);
        continue;
      }
      if (!existing) meanings.set(key, {
        text: candidate.description, definition: { version: 1, id: key, description: candidate.description }
      });
      if (twoD.has(key)) {
        report(`Duplicate 2D binding ${key}: performance-bindings/2d/${key}.json and speech-motions (${parentId})`);
        duplicate.add(key);
      } else flat.set(key, { ...candidate, archive: entry });
    }
  }
  for (const [key, binding] of twoD) {
    if (duplicate.has(key)) continue;
    const meaning = meanings.get(key);
    if (!meaning) {
      report(`performance-bindings/2d/${key}.json: missing or conflicting performance`);
      continue;
    }
    flat.set(key, {
      description: meaning.text, targets: binding.targets, clips: binding.clips,
      archive: archive.save(key, { body: "2d", performance: meaning.definition, binding: binding.definition })
    });
  }
  for (const [key, binding] of threeD) {
    const meaning = meanings.get(key);
    if (!meaning) {
      report(`performance-bindings/3d/${key}.json: missing or conflicting performance`);
      continue;
    }
    const clips = new Map<string, unknown>();
    const targets: Partial<Record<Target, string>> = {};
    for (const [target, clipId] of Object.entries(binding.targets)) {
      const source = motions.speech.get(clipId);
      if (!source) {
        report(`performance-bindings/3d/${key}.json: unavailable speech clip ${clipId} for ${target}`);
        continue;
      }
      targets[target as Target] = clipId;
      clips.set(clipId, source.clip);
    }
    if (clips.size) spatial.set(key, {
      description: meaning.text, targets,
      archive: archive.save(key, {
        body: "3d", performance: meaning.definition, binding: binding.definition, clips: Object.fromEntries(clips)
      })
    });
  }
  const settled = archive.settle();
  const original = snapshot(flat, archive.directory, settled, (candidate, key) => ({ clip: candidate.clips[key]! }));
  return {
    get catalog() { return original.catalog; },
    resolve: original.resolve,
    archiveSettled: settled,
    stage3d: motions.approval,
    forTwoD(parameters, slots) {
      return snapshot(flat, archive.directory, settled, (candidate, key) => {
        const clip = candidate.clips[key]!;
        return speechMotionModelIssue(clip, parameters, slots) ? null : { clip };
      });
    },
    forThreeD(capabilities) {
      const ids = new Set(capabilities.speechIds);
      const speech = snapshot(spatial, archive.directory, settled, (_, clipId) => {
        const source = motions.speech.get(clipId);
        return source && ids.has(clipId) && playableStage3dMotion(source.clip, capabilities) ? { clipId } : null;
      });
      return {
        get catalog() { return speech.catalog; },
        resolve: speech.resolve, archiveSettled: settled, neutral: motions.selectNeutral(capabilities),
        durationMs: clipId => motions.speech.get(clipId)?.clip.durationMs ?? 0
      };
    }
  };
}
