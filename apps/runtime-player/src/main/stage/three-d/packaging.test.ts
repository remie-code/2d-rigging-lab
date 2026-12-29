import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { build } from "../../../../package.json";
import dependencies from "../../../../../hand-tracking-native/release-sha256.json";

const hook = "../../../../" + build.beforePack;
const { default: beforePack, checkStage3dResources } = await import(hook);
const { default: afterPack } = await import("../../../../" + build.afterPack);

// Only redirect the two production locations used by the packaging hook.
let root: string;
vi.mock("node:url", async importOriginal => {
  const url = await importOriginal<typeof import("node:url")>();
  return {
    ...url,
    fileURLToPath(location: URL) {
      if (location.pathname.endsWith("/runtime-player/native/spout2/out/production/")) return join(root, "sender");
      if (location.pathname.endsWith("/player-3d/local/build/")) return join(root, "runtime");
      throw new Error(`Unexpected packaging path: ${location}`);
    }
  };
});

// The SDK notice is not in the repository. Map only the normalized fixture
// to its expected digest and keep the real hash for all other contents.
vi.mock("node:crypto", async importOriginal => {
  const crypto = await importOriginal<typeof import("node:crypto")>();
  return {
    ...crypto,
    createHash: (algorithm: string) => ({
      update(text: string | Buffer) {
        if (algorithm === "sha256" && text === "fixture\nnotice") {
          return { digest: () => "251b75ad4ae79cca7cfab4745cdb8d6d981fffd67ccde748c9f2f22be45919be" };
        }
        if (Buffer.isBuffer(text) && text.toString().startsWith("fixture-notice:")) {
          const file = text.toString().slice("fixture-notice:".length);
          return { digest: () => dependencies[file as keyof typeof dependencies] };
        }
        return crypto.createHash(algorithm).update(text);
      }
    })
  };
});

const production = "SpoutSenderNames\0ActiveSenderName\0";
const isolated = "RiggingLabPhase2SenderList\0RiggingLabPhase2Active\0";
const inspect = "Expected send NAME WIDTH HEIGHT or inspect NAME\0";
const inspectLive = "inspect-live\0";
const plugin = "runtime/Stage3D_Data/Plugins/x86_64/StageSpout.dll";
const info = "runtime/Stage3D_Data/app.info";
const entry = "runtime/Stage3D_Data/RuntimeInitializeOnLoads.json";

async function put(relative: string, value: string | Buffer) {
  const file = join(root, relative);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, value);
}

const handDir = "resources/hand-tracking";
const camera = "rtmw-camera.exe";
const context = () => ({ appOutDir: root, packager: { config: structuredClone(build) } });

async function prepareHands() {
  vi.stubEnv("HAND_TRACKING_RELEASE_DIR", join(root, handDir));
  const bytes = Buffer.alloc(128);
  bytes.write("MZ");
  bytes.writeUInt32LE(64, 60);
  bytes.write("PE", 64);
  bytes.writeUInt16LE(0x8664, 68);
  bytes.write("--list\0--camera", 70, "utf16le");
  bytes.write("onnxruntime.dll", 105);
  await put(handDir + "/" + camera, bytes);
  for (const file of Object.keys(dependencies)) await put(handDir + "/" + file, "fixture-notice:" + file);
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "stage3d-package-"));
  for (const file of [
    "Stage3D.exe", "UnityPlayer.dll", "UnityCrashHandler64.exe", "MonoBleedingEdge/EmbedRuntime/mono-2.0-bdwgc.dll",
    "Stage3D_Data/Managed/Assembly-CSharp.dll", "Stage3D_Data/Managed/RiggingLab.Stage3D.Format.dll",
    "Stage3D_Data/globalgamemanagers"
  ]) await put("runtime/" + file, "fixture");
  await put(info, "RiggingLab\r\nStage3D\r\n");
  await put(entry, JSON.stringify({
    root: [{ assemblyName: "Assembly-CSharp", className: "StagePlayer", methodName: "Launch" }]
  }));
  await put("sender/spout2-sender.exe", inspect + inspectLive + production);
  await put(plugin, production);
  for (const folder of ["sender", "runtime"]) await put(folder + "/Spout2-LICENSE.txt", "fixture\r\nnotice");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it("packs only the camera, pinned dependencies and notices outside asar", async () => {
  expect(build.beforePack).toBe("./scripts/check-stage3d-resources.mjs");
  expect(build.extraResources).toContainEqual({ from: "../player-3d/local/build", to: "stage3d" });
  expect(build.extraResources).toContainEqual({
    from: "native/spout2/out/production", to: "spout2", filter: ["spout2-sender.exe", "Spout2-LICENSE.txt"]
  });
  await prepareHands();
  const pack = context();
  await beforePack(pack);
  await beforePack(pack);
  expect(pack.packager.config.extraResources.filter(file => file.to === "hand-tracking")).toEqual([{
    from: join(root, handDir), to: "hand-tracking", filter: [camera, ...Object.keys(dependencies)]
  }]);
  await afterPack(pack);
  await rm(join(root, handDir, "DirectML.dll"));
  await expect(afterPack(pack)).rejects.toThrow(/Missing hand tracking files/);
});

it.each([undefined, "relative", ""])("requires an absolute pack-only release directory (%s)", async path => {
  vi.stubEnv("HAND_TRACKING_RELEASE_DIR", path);
  await expect(beforePack(context())).rejects.toThrow(/HAND_TRACKING_RELEASE_DIR/);
});

it.each([
  [camera, /Invalid x64/],
  ["onnxruntime.dll", /Unexpected hand tracking dependency/],
  ["notices/directml/LICENSE.txt", /Unexpected hand tracking dependency/],
  ["end2end.onnx", /Unexpected file/],
  ["notices/hidden/extra.bin", /Unexpected file/]
] as const)("rejects unexpected hand release content at %s", async (file, error) => {
  await prepareHands();
  await put(handDir + "/" + file, "unexpected");
  await expect(beforePack(context())).rejects.toThrow(error);
});

it("rejects a linked notices directory before descending into it", async () => {
  await prepareHands();
  const notices = join(root, handDir, "notices");
  await rm(notices, { recursive: true });
  await symlink(join(root, "sender"), notices, "junction");
  await expect(beforePack(context())).rejects.toThrow(/Invalid hand tracking directory/);
});

it.each([
  ["runtime/Stage3D.exe", "", /Invalid Stage3D runtime file/],
  ["runtime/Stage3D_Data/Managed/Assembly-CSharp.dll", "", /Invalid Stage3D runtime file/],
  [entry, '{"root":[]}', /Missing Stage3D entry point/],
  ["runtime/subdir/avatar.BUNDLE", "asset", /Remove model exports/],
  ["runtime/subdir/end2end.onnx", "asset", /Remove model exports/],
  ["runtime/subdir/model.stage3d.JSON", "{}", /Remove model exports/],
  ["sender/spout2-sender.exe", inspectLive + production, /inspect-capable sender/],
  ["sender/spout2-sender.exe", inspect + production, /inspect-live-capable sender/],
  ["sender/spout2-sender.exe", inspect + "inspect-live-extra\0" + production, /inspect-live-capable sender/],
  ["sender/spout2-sender.exe", inspect + inspectLive + isolated, /production Spout2/],
  [plugin, isolated, /production Spout2/],
  [plugin, production + isolated, /isolated Spout2/],
  ["sender/Spout2-LICENSE.txt", "changed", /license notices/],
  ["runtime/Spout2-LICENSE.txt", "changed", /license notices/]
] as const)("blocks packaging with invalid %s (case %#)", async (file, value, error) => {
  await put(file, value);
  await expect(beforePack()).rejects.toThrow(error);
});

it("allows the isolated build only for the explicit isolated check", async () => {
  await put(info, "RiggingLab\nStage3D-isolated");
  await put(plugin, isolated);
  await expect(beforePack()).rejects.toThrow("Expected the Stage3D Unity build");
  await checkStage3dResources(join(root, "runtime"), true);
});
