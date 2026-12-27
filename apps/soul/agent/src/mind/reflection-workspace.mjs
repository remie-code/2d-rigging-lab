// @ts-check
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, mkdtemp, open, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/** @typedef {(jpegFrames: readonly Buffer[], capturedAtMs?: readonly number[]) => void} AcceptScreens */
/** @typedef {Readonly<{id: string, order: number, acceptedAtMs: number, capturedAtMs: number|null,
 *   mediaType: "image/jpeg", size: number, sha256: string}>} ReflectionPhoto */

/** @param {Buffer} bytes */
const digest = bytes => createHash("sha256").update(bytes).digest("hex");

/** @param {object[]} rows */
function jsonLines(rows) {
  return rows.map(row => JSON.stringify(row) + "\n").join("");
}

/**
 * Keep the originals outside the diary and the session's short-lived localImage directory.
 * Only the in-memory manifest can resolve an ID. The model may edit any file in the room.
 * @param {object} options
 * @param {string} options.roleId
 * @param {string} [options.venueId]
 * @param {() => number} [options.nowImpl]
 * @param {() => void} [options.onPhotoFailure]
 * @param {string} [options.tempDir]
 * @param {typeof writeFile} [options.writeFileImpl]
 */
export function createReflectionWorkspace({
  roleId, venueId = randomUUID(), nowImpl = Date.now, onPhotoFailure,
  tempDir = tmpdir(), writeFileImpl = writeFile
}) {
  /** @type {Map<string, ReflectionPhoto>} */
  const manifest = new Map();
  /** @type {string | undefined} */
  let directory;
  let photosReady = false;
  let writes = Promise.resolve();
  let order = 0;
  let disposed = false;
  let warned = false;
  /** @type {ReturnType<typeof buildRoom> | undefined} */
  let prepared;

  async function rootPath() {
    directory ??= await mkdtemp(resolve(tempDir, "soul-reflection-"));
    if (!photosReady) {
      await mkdir(join(directory, "photos"));
      photosReady = true;
    }
    return directory;
  }

  /** @type {AcceptScreens} */
  function accept(jpegFrames, capturedAtMs) {
    if (disposed || prepared) return;
    const acceptedAtMs = nowImpl();
    // Serialise writes, not turns. The session already owns these immutable snapshots.
    jpegFrames.forEach((bytes, index) => {
      const number = ++order;
      const captured = capturedAtMs?.[index] ?? null;
      writes = writes.then(async () => {
        const root = await rootPath();
        const id = "p" + String(number).padStart(8, "0");
        const sha256 = digest(bytes);
        const path = join(root, "photos", id + ".jpg");
        try {
          await writeFileImpl(path, bytes, { flag: "wx", mode: 0o600 });
        } catch (error) {
          await rm(path, { force: true }).catch(() => {});
          throw error;
        }
        manifest.set(id, Object.freeze({
          id, order: number, acceptedAtMs, capturedAtMs: captured,
          mediaType: "image/jpeg", size: bytes.length, sha256
        }));
      }).catch(() => {
        if (warned) return;
        warned = true;
        try { onPhotoFailure?.(); } catch {}
      });
    });
  }

  /** @param {readonly import("../ears/transcript-buffer.mjs").TranscriptEntry[]} transcript */
  async function buildRoom(transcript) {
    await writes;
    const root = await rootPath();
    const canonicalRoot = await realpath(root);
    const photos = Object.freeze([...manifest.values()]);
    // The transcript uses stream-relative audio positions. Join by wall clock instead.
    await writeFileImpl(join(root, "conversation.jsonl"), jsonLines(transcript.map(
      ({ seq, appendedAtMs, speaker, displayName, text }) => ({
        seq, time: new Date(appendedAtMs).toISOString(), appendedAtMs, speaker, displayName, text
      })
    )), { flag: "wx", mode: 0o600 });
    await writeFileImpl(join(root, "photos.jsonl"), jsonLines(photos.map(
      ({ id, order, acceptedAtMs, capturedAtMs }) => ({
        id, order, time: new Date(acceptedAtMs).toISOString(), acceptedAtMs, capturedAtMs, path: "photos/" + id + ".jpg"
      })
    )), { flag: "wx", mode: 0o600 });

    /** @param {string} id */
    async function readPhoto(id) {
      const photo = manifest.get(id);
      if (!photo || disposed) throw new Error("Unknown reflection photo");
      if (!(await lstat(root)).isDirectory() || !(await lstat(join(root, "photos"))).isDirectory()) {
        throw new Error("Invalid reflection workspace");
      }
      const path = join(root, "photos", photo.id + ".jpg");
      const item = await lstat(path);
      if (!item.isFile() || item.nlink !== 1 || item.size !== photo.size ||
          await realpath(path) !== join(canonicalRoot, "photos", photo.id + ".jpg")) {
        throw new Error("Invalid reflection photo");
      }
      const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        const opened = await file.stat();
        if (!opened.isFile() || opened.dev !== item.dev || opened.ino !== item.ino ||
            opened.nlink !== 1 || opened.size !== photo.size) throw new Error("Invalid reflection photo");
        const bytes = await file.readFile();
        if (bytes.length !== photo.size || digest(bytes) !== photo.sha256) throw new Error("Changed reflection photo");
        return bytes;
      } finally {
        await file.close();
      }
    }
    return Object.freeze({ roleId, venueId, root, photos, readPhoto });
  }

  return {
    accept,
    /** @param {readonly import("../ears/transcript-buffer.mjs").TranscriptEntry[]} transcript */
    prepare(transcript) {
      if (disposed) throw new Error("Reflection workspace closed");
      return prepared ??= buildRoom(transcript);
    },
    async dispose() {
      disposed = true;
      await (prepared ?? writes).catch(() => {});
      manifest.clear();
      if (directory) await rm(directory, { recursive: true, force: true, maxRetries: 3 });
    }
  };
}
