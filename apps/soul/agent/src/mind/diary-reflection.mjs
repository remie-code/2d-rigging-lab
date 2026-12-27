// @ts-check
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, realpath, unlink } from "node:fs/promises";
import { join } from "node:path";
import { committedPhotoObject, listMemoryTreeFiles, readMemoryBodyBlob, stageAndListMemoryFiles } from "../memory/memory-store.mjs";

/** @typedef {import("./codex-reflection.mjs").ReflectionRoom} ReflectionRoom */
/** @typedef {{id: string, caption: string, acceptedAtMs: number, read: () => Promise<Buffer>}} DiaryPhoto */
/** @typedef {{roleId: string, message: string, photos: readonly DiaryPhoto[]}} DiaryReflection */

/** @param {string} roleId @param {Buffer} bytes */
export function diaryPhotoId(roleId, bytes) {
  return "photo:" + createHash("sha256").update(roleId).update("\0").update(bytes).digest("hex");
}

/** @param {string} root */
async function readSelection(root) {
  const file = await openDiaryFile(root, "reflection.json").catch(error => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (!file) return {};
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await file.readFile()));
  } finally {
    await file.close();
  }
}

/** @param {unknown} value @param {string[]} keys */
function onlyKeys(value, keys) {
  return !!value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).every(key => keys.includes(key));
}

/**
 * The room is writable. Only its in-process manifest and readPhoto may supply images.
 * Validate one at a time and re-read on commit, so an unlimited selection needn't stay in RAM.
 * @param {ReflectionRoom} room
 * @param {string | undefined} roleId
 * @param {(line: string) => void} [onWarning]
 * @returns {Promise<DiaryReflection | undefined>}
 */
export async function readDiaryReflection(room, roleId, onWarning) {
  let warned = false;
  function warn() {
    if (warned) return;
    warned = true;
    try { onWarning?.("memory: could not read part or all of the reflection"); } catch { /* diagnostics only */ }
  }
  if (!roleId || roleId !== room.roleId) {
    warn();
    return;
  }
  let selection;
  try {
    selection = await readSelection(room.root);
    if (!onlyKeys(selection, ["message", "photos"])) throw new Error("Invalid reflection");
  } catch {
    warn();
    return;
  }
  if (selection.message !== undefined && typeof selection.message !== "string") warn();
  const message = typeof selection.message === "string" ? selection.message.trim() : "";
  if (selection.photos !== undefined && !Array.isArray(selection.photos)) warn();
  const manifest = new Map(room.photos.map(photo => [photo.id, photo]));
  const seen = new Set();
  /** @type {DiaryPhoto[]} */
  const photos = [];
  for (const item of Array.isArray(selection.photos) ? selection.photos : []) {
    if (!onlyKeys(item, ["id", "caption"]) || typeof item.id !== "string" || !manifest.has(item.id) ||
        (item.caption !== undefined && typeof item.caption !== "string")) {
      warn();
      continue;
    }
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    const candidate = manifest.get(item.id);
    if (!candidate) continue;
    try {
      const read = () => room.readPhoto(candidate.id);
      photos.push({
        id: diaryPhotoId(roleId, await read()), caption: item.caption?.trim() ?? "",
        acceptedAtMs: candidate.acceptedAtMs, read
      });
    } catch {
      warn();
    }
  }
  if (message || photos.length) return { roleId, message, photos };
}

/** @param {readonly {path: string, object: string, mode?: string}[]} files */
export function diaryPhotoSnapshot(files) {
  return files.filter(file => /^_photos(?:\/|$)/i.test(file.path))
    .map(({ path, object, mode }) => JSON.stringify([path, object, mode])).sort();
}

/** Include names ignored by Git. Never walk through a redirected photo folder.
 * @param {string} dir
 * @returns {Promise<string[] | null>}
 */
export async function diaryPhotoNames(dir) {
  const folder = join(dir, "_photos");
  try {
    if (!(await lstat(folder)).isDirectory() || await realpath(folder) !== join(await realpath(dir), "_photos")) return null;
    return (await readdir(folder)).sort();
  } catch (error) {
    return /** @type {NodeJS.ErrnoException} */ (error).code === "ENOENT" ? [] : null;
  }
}

/** Reject writer-created files even when Git ignores them. Only remove newly added
 * regular files in the reserved filename format, never a pre-existing file or a rename.
 * @param {string} dir @param {string[] | null} before @param {string[] | null} after
 */
export async function verifyPhotoNames(dir, before, after) {
  if (!before || !after) throw new Error("Invalid photo folder");
  if (before.length === after.length && before.every((name, i) => name === after[i])) return;
  const current = new Set(after);
  if (before.every(name => current.has(name))) {
    const previous = new Set(before.map(name => name.toLowerCase()));
    for (const name of after) {
      if (!/^[0-9a-f]{64}\.jpg$/.test(name) || previous.has(name)) continue;
      const relative = "_photos/" + name;
      const file = await openDiaryFile(dir, relative);
      await file.close();
      await unlink(join(dir, relative));
    }
  }
  throw new Error("Writer changed the photo folder");
}

/**
 * Re-open a regular file in the role's tree, never a link, hardlink or redirected parent.
 * @param {string} dir
 * @param {string} relative
 * @param {boolean} [append]
 */
async function openDiaryFile(dir, relative, append = false) {
  if (!(await lstat(dir)).isDirectory()) throw new Error("Invalid diary directory");
  const path = join(dir, relative);
  const item = await lstat(path);
  if (!item.isFile() || item.nlink !== 1 || await realpath(path) !== join(await realpath(dir), relative)) {
    throw new Error("Invalid diary file");
  }
  const flags = append ? constants.O_RDWR | constants.O_APPEND : constants.O_RDONLY;
  const file = await open(path, flags | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.ino !== item.ino || stat.dev !== item.dev) {
      throw new Error("Changed diary file");
    }
    return file;
  } catch (error) {
    await file.close();
    throw error;
  }
}

/** @param {string} id */
export function diaryPhotoPath(id) {
  if (!/^photo:[a-f0-9]{64}$/.test(id)) throw new Error("Invalid diary photo ID");
  return "_photos/" + id.slice(6) + ".jpg";
}

/** @param {string} dir @param {string} roleId @param {string} id */
export async function readDiaryPhoto(dir, roleId, id) {
  const path = diaryPhotoPath(id);
  const object = await committedPhotoObject(dir, path);
  const file = await openDiaryFile(dir, path);
  try {
    const bytes = await file.readFile();
    const blob = createHash(object.length === 64 ? "sha256" : "sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
    if (blob !== object || diaryPhotoId(roleId, bytes) !== id) throw new Error("Changed diary photo");
    return bytes;
  } finally {
    await file.close();
  }
}

/** @param {string} dir @param {string} roleId @param {DiaryPhoto} photo @param {string[]} created */
async function storePhoto(dir, roleId, photo, created) {
  const bytes = await photo.read();
  if (diaryPhotoId(roleId, bytes) !== photo.id) throw new Error("Changed selection");
  const path = join(dir, diaryPhotoPath(photo.id));
  const file = await open(path, "wx", 0o600).catch(error => {
    if (error.code !== "EEXIST") throw error;
    return null;
  });
  if (!file) {
    if (!created.includes(path)) await readDiaryPhoto(dir, roleId, photo.id);
    return;
  }
  created.push(path);
  try {
    await file.writeFile(bytes);
  } finally {
    await file.close();
  }
}

/**
 * Run after the writer has stopped, before the same commit. A photo-only update may
 * use the same venue's last checkpoint even when the writer has no prose to add.
 * @param {string} dir
 * @param {DiaryReflection | undefined} reflection
 * @param {(path: string) => boolean} isBody
 * @param {readonly string[]} existingFiles
 */
export async function attachDiaryPhotos(dir, reflection, isBody, existingFiles) {
  const tree = await listMemoryTreeFiles({ dir });
  const staged = await stageAndListMemoryFiles({ dir });
  if (!tree.ok || !staged.ok || !(await lstat(dir)).isDirectory() ||
      JSON.stringify(diaryPhotoSnapshot(tree.files)) !== JSON.stringify(diaryPhotoSnapshot(staged.files))) {
    throw new Error("Cannot verify diary photos");
  }
  /** @param {import("../memory/memory-store.mjs").MemoryFileEntry} file */
  const regularBody = file => isBody(file.path) && /^100(644|755)$/.test(file.mode);
  const original = new Map(tree.files.filter(regularBody).map(file => [file.path, file.object]));
  const current = new Map(staged.files.filter(regularBody).map(file => [file.path, file.object]));
  const changed = [...current.keys()].filter(path => original.get(path) !== current.get(path));
  if (tree.files.some(file => file.path.startsWith("_photos/"))) {
    await preservePhotoLines(dir, original, current, changed);
  }
  if (!reflection?.photos.length) return;
  const target = changed[0] ?? existingFiles.find(path => original.has(path) && current.has(path));
  if (!target) return; // No checkpoint or new body. Leave this to the writer's normal retry.
  const folder = join(dir, "_photos");
  await mkdir(folder, { recursive: true });
  if (!(await lstat(folder)).isDirectory() || await realpath(folder) !== join(await realpath(dir), "_photos")) {
    throw new Error("Invalid diary folder");
  }
  /** @type {string[]} */
  const created = [];
  try {
    const lines = [];
    for (const photo of reflection.photos) {
      await storePhoto(dir, reflection.roleId, photo, created);
      const time = new Date(photo.acceptedAtMs).toISOString();
      const caption = photo.caption ? " " + JSON.stringify(photo.caption) : "";
      lines.push(`- 写真 [${photo.id}] ${time}${caption}`);
    }
    await appendPhotoLines(dir, target, lines);
    // A local ignore rule mustn't leave a committed reference to an untracked file.
    const final = await stageAndListMemoryFiles({ dir });
    if (!final.ok) throw new Error("Cannot stage diary photos");
    const paths = new Set(final.files.map(file => file.path));
    if (reflection.photos.some(photo => !paths.has(diaryPhotoPath(photo.id)))) throw new Error("Untracked diary photo");
  } catch (error) {
    // git clean doesn't cover ignored files. Only unlink files we just created exclusively.
    for (const path of created) await unlink(path).catch(() => {});
    throw error;
  }
}

/** @param {string} text */
function photoLines(text) {
  return text.split(/\r?\n/).filter(line => /^- 写真 \[photo:[a-f0-9]{64}\] /.test(line));
}

/**
 * Restore missing lines on a same-path rewrite. With a removal or rename we don't
 * know which new body should inherit a photo. Reject the write if any link was lost.
 * @param {string} dir
 * @param {Map<string, string>} original
 * @param {Map<string, string>} current
 * @param {string[]} changed
 */
async function preservePhotoLines(dir, original, current, changed) {
  let removedPhotos = false;
  /** @type {Map<string, number>} */
  const required = new Map();
  for (const [path, object] of original) {
    if (current.get(path) === object) continue;
    const refs = photoLines(await readMemoryBodyBlob(dir, object));
    if (!refs.length) continue;
    for (const line of refs) required.set(line, (required.get(line) ?? 0) + 1);
    if (current.has(path)) await appendPhotoLines(dir, path, refs);
    else removedPhotos = true;
  }
  if (!removedPhotos) return;
  for (const path of changed) {
    const file = await openDiaryFile(dir, path);
    try {
      for (const line of photoLines(await file.readFile("utf8"))) {
        const count = required.get(line);
        if (count === 1) required.delete(line);
        else if (count) required.set(line, count - 1);
      }
    } finally {
      await file.close();
    }
  }
  if (required.size) throw new Error("Missing diary photo references");
}

/** @param {string} dir @param {string} path @param {string[]} lines */
async function appendPhotoLines(dir, path, lines) {
  const file = await openDiaryFile(dir, path, true);
  try {
    const existing = new Set((await file.readFile("utf8")).split(/\r?\n/));
    const missing = lines.filter(line => !existing.has(line));
    if (missing.length) await file.appendFile("\n\n" + missing.join("\n") + "\n", "utf8");
  } finally {
    await file.close();
  }
}
