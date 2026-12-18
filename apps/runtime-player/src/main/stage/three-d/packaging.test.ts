import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { build } from "../../../../package.json";

const hook = "../../../../" + build.beforePack;
const { default: beforePack, checkStage3dResources } = await import(hook);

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
      update(text: string) {
        if (algorithm === "sha256" && text === "fixture\nnotice") {
          return { digest: () => "251b75ad4ae79cca7cfab4745cdb8d6d981fffd67ccde748c9f2f22be45919be" };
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

async function put(relative: string, value: string) {
  const file = join(root, relative);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, value);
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
  await rm(root, { recursive: true, force: true });
});

it("runs the pre-pack check for the two production resources copied outside asar", async () => {
  expect(build.beforePack).toBe("./scripts/check-stage3d-resources.mjs");
  expect(build.extraResources).toContainEqual({ from: "../player-3d/local/build", to: "stage3d" });
  expect(build.extraResources).toContainEqual({
    from: "native/spout2/out/production", to: "spout2", filter: ["spout2-sender.exe", "Spout2-LICENSE.txt"]
  });
  await beforePack();
});

it.each([
  ["runtime/Stage3D.exe", "", /Invalid Stage3D runtime file/],
  ["runtime/Stage3D_Data/Managed/Assembly-CSharp.dll", "", /Invalid Stage3D runtime file/],
  [entry, '{"root":[]}', /Missing Stage3D entry point/],
  ["runtime/subdir/avatar.BUNDLE", "asset", /Remove model exports/],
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
