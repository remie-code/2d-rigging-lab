// W5 only. Preserve the isolated Unity player, its product identity and the original inspection.
import assert from "node:assert/strict";
import { constants, copyFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { check, regular } from "../../player-stage-phase4/verify/runtime/guard.mjs";
import { pinned, survey } from "../deploy/inspection.mjs";
import { root } from "./guard.mjs";

const inspection = "cef6d2a9-4751-451c-9afe-7b902480b40f";
const manifest = "ba823aab9110d54ab4fbd7ec3d06702edea33df0fb43ade60c44b25ad23b8573";
const candidate = "candidate-nn7Xvj";
const productionHash = "413595d700d9171c4abf2a8ce75e7b2eb3c25de4ced762ec3e9f49423789e546";
const senders = ["resources/spout2/spout2-sender.exe",
  "resources/stage3d/Stage3D_Data/Plugins/x86_64/StageSpout.dll"];

export function senderProbe(request, isolated, run) {
  check(request.mode === "--obs" && request.standard && request.inspection === inspection &&
    request.manifest === manifest && dirname(run) === root &&
    isolated === join(dirname(root), "deploy", inspection, "inspection/win-unpacked"));
  const base = resolve(import.meta.dirname, "../../player-stage-phase3/stage/local", candidate);
  const original = pinned(join(dirname(isolated), "manifest.json"), manifest);
  const normal = pinned(join(base, "manifest.json"), productionHash);
  check(original.candidateName === candidate && original.productionManifestSha256 === productionHash);
  const expected = { ...original.files };
  for (const file of senders) {
    check(expected[file] && normal.files[file] && expected[file] !== normal.files[file]);
    expected[file] = normal.files[file];
  }
  const app = join(regular(run, true), "sender-probe");
  mkdirSync(app);
  for (const file of Object.keys(expected)) {
    const source = senders.includes(file) ? join(base, "win-unpacked") : isolated;
    const out = join(app, file);
    mkdirSync(dirname(out), { recursive: true });
    regular(dirname(out), true);
    copyFileSync(regular(join(source, file)), out, constants.COPYFILE_EXCL);
  }
  const verify = () => assert.deepEqual(survey(app), expected);
  verify();
  return { app, verify };
}
