// @ts-check

import { unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";

import { readWavPcm } from "../voice/wav-pcm.mjs";
import { wavDurationSec } from "../voice/wav-duration.mjs";

/** @typedef {{label: string; wav: Uint8Array}} DirectAudioClip */
/** @typedef {{status: "sent" | "unsupported-model" | "persistent-thread" | "thread-persistence-unknown" | "preparation-failed" | "invalidated"; clipCount: number}} DirectAudioInput */
/** @typedef {import("./fire-direct-audio.mjs").AudioSource} AudioSource */
/** @typedef {{source: AudioSource; audioClips: readonly DirectAudioClip[]; isAudioInputCurrent?: () => boolean}} DirectAudioSource */
/** @typedef {{source: AudioSource} & DirectAudioInput} DirectAudioSourceInput */

/** @param {string[]} paths */
export function removeTempFiles(paths) {
  for (const filePath of paths) {
    try { unlinkSync(filePath); } catch {}
  }
}

/** @param {readonly DirectAudioClip[]} clips */
function copyClips(clips) {
  return clips.map((clip) => {
    const label = typeof clip?.label === "string" ? clip.label.trim() : "";
    if (!label) throw new TypeError("Audio clip needs a label.");
    const { pcm, sampleRate, channels } = readWavPcm(clip.wav);
    const bytesPerFrame = channels * 2;
    if (!pcm.byteLength || pcm.byteLength % bytesPerFrame !== 0 ||
        pcm.byteLength / (sampleRate * bytesPerFrame) !== wavDurationSec(clip.wav)) {
      throw new TypeError("Audio clip needs complete PCM frames.");
    }
    return { label, wav: Buffer.from(clip.wav) };
  });
}

/**
 * Copy caller-owned WAVs before the first await. Each source has an atomic
 * group of wavs, independent of other sources and of the text/image input.
 * @param {{audioSources?: readonly DirectAudioSource[]; audioClips?: readonly DirectAudioClip[]; isAudioInputCurrent?: () => boolean}} options
 * @param {boolean} supported
 * @param {string} workingDirectory
 */
export function createCodexAudioDelivery(options, supported, workingDirectory) {
  const { audioSources, audioClips, isAudioInputCurrent } = options;
  const batches = audioSources ?? (audioClips ? [{ source: null, audioClips, isAudioInputCurrent }] : []);
  const groups = batches.filter((batch) => batch.audioClips.length > 0).map((batch) => {
    /** @type {ReturnType<typeof copyClips>} */
    let clips = [];
    if (supported) {
      try { clips = copyClips(batch.audioClips); } catch {}
    }
    return {
      source: batch.source,
      clips,
      isCurrent: batch.isAudioInputCurrent,
      /** @type {string[]} */
      files: [],
      /** @type {Array<{type: string; text?: string; path?: string}>} */
      blocks: [],
      /** @type {DirectAudioInput["status"]} */
      status: "preparation-failed"
    };
  });

  return {
    /** @param {boolean} effectiveModelSupported @param {boolean | null | undefined} ephemeral */
    stage(effectiveModelSupported, ephemeral) {
      for (const group of groups) {
        if (!supported || !effectiveModelSupported) {
          group.status = "unsupported-model";
        } else if (ephemeral !== true) {
          group.status = ephemeral === false ? "persistent-thread" : "thread-persistence-unknown";
        } else if (group.clips.length) {
          try {
            for (const { label, wav } of group.clips) {
              const filePath = path.join(workingDirectory, `audio-${randomUUID()}.wav`);
              group.files.push(filePath);
              writeFileSync(filePath, wav, { mode: 0o600 });
              group.blocks.push({ type: "text", text: label }, { type: "localAudio", path: filePath });
            }
            group.status = "sent";
          } catch {
            removeTempFiles(group.files);
            group.blocks = [];
          }
        }
      }
      // Check generations after staging all clips, immediately before turn/start.
      for (const group of groups) {
        if (group.status !== "sent" || group.isCurrent === undefined) continue;
        let current = false;
        try { current = group.isCurrent() === true; } catch {}
        if (!current) {
          removeTempFiles(group.files);
          group.blocks = [];
          group.status = "invalidated";
        }
      }
      return groups.flatMap(({ blocks }) => blocks);
    },
    report() {
      if (audioSources !== undefined) {
        const audioInputs = groups.flatMap(({ source, status, clips }) => source === null ? [] : [
          { source, status, clipCount: status === "sent" ? clips.length : 0 }
        ]);
        return audioInputs.length ? { audioInputs } : {};
      }
      const legacy = groups[0];
      return legacy ? { audioInput: {
        status: legacy.status, clipCount: legacy.status === "sent" ? legacy.clips.length : 0
      } } : {};
    },
    cleanup() {
      for (const group of groups) removeTempFiles(group.files);
    }
  };
}
