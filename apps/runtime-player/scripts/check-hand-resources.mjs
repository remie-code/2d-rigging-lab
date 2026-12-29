import { createHash } from "node:crypto";
import { lstat, readdir, readFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";

// Unmodified files from the ONNX Runtime DirectML 1.22.0 and DirectML 1.15.4 packages.
const handDependencies = JSON.parse(await readFile(
  new URL("../../hand-tracking-native/release-sha256.json", import.meta.url), "utf8"
));
const camera = "rtmw-camera.exe";
const files = [camera, ...Object.keys(handDependencies)];

function checkCamera(bytes) {
  // MSVC build output varies. Check x64 PE and the two supported commands.
  const pe = bytes.length >= 64 ? bytes.readUInt32LE(60) : 0;
  if (pe < 64 || pe + 6 > bytes.length || bytes.readUInt16LE(0) !== 0x5a4d ||
      bytes.readUInt32LE(pe) !== 0x4550 || bytes.readUInt16LE(pe + 4) !== 0x8664 ||
      !bytes.includes(Buffer.from("--list", "utf16le")) ||
      !bytes.includes(Buffer.from("--camera", "utf16le")) || !bytes.includes("onnxruntime.dll")) {
    throw new Error("Invalid x64 hand tracking camera executable");
  }
}

export async function checkHandResources(directory) {
  const missing = new Set(files);
  async function visit(relative) {
    const path = join(directory, relative);
    // Never follow a junction or symbolic link to another release or private data.
    if (!(await lstat(path)).isDirectory()) throw new Error("Invalid hand tracking directory");
    for (const name of await readdir(path)) {
      const file = relative ? relative + "/" + name : name;
      if (files.some(expected => expected.startsWith(file + "/"))) {
        await visit(file);
        continue;
      }
      if (!missing.delete(file)) throw new Error("Unexpected file in hand tracking release");
      const source = join(directory, file);
      if (!(await lstat(source)).isFile()) throw new Error("Invalid hand tracking file: " + file);
      const bytes = await readFile(source);
      if (file === camera) checkCamera(bytes);
      else if (createHash("sha256").update(bytes).digest("hex") !== handDependencies[file]) {
        throw new Error("Unexpected hand tracking dependency or notice: " + file);
      }
    }
  }
  await visit("");
  if (missing.size) throw new Error("Missing hand tracking files: " + [...missing].join(", "));
}

export async function includeHandResources({ packager }) {
  const input = process.env.HAND_TRACKING_RELEASE_DIR;
  if (!input || !isAbsolute(input) || input.includes("${")) {
    throw new Error("Set HAND_TRACKING_RELEASE_DIR to an absolute release directory");
  }
  const from = resolve(input);
  await checkHandResources(from);
  // electron-builder resolves 'from' against the project before macro expansion.
  // Insert the checked absolute path before it constructs its extraResources matchers.
  const extra = packager.config.extraResources;
  const previous = extra.find(resource => resource.to === "hand-tracking");
  if (previous) {
    if (previous.from !== from || JSON.stringify(previous.filter) !== JSON.stringify(files)) {
      throw new Error("Conflicting hand tracking resource configuration");
    }
  } else extra.push({ from, to: "hand-tracking", filter: [...files] });
}

export default async function afterPack({ appOutDir }) {
  await checkHandResources(join(appOutDir, "resources", "hand-tracking"));
}
