// W4, Windows / Node 24. Read only the settings covered by W3 between switches.
import { join } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { readers } from "./audit.mjs";
import { compare, settings } from "./normal.mjs";
import { base, check, digest, readPlan } from "../verify/runtime/guard.mjs";

const candidate = join(base, "migration/8abf9efe-cfa3-49eb-b2ea-d90dd3569041/apply/data");
const selection = "slots/tracking-default/stage-selection/runtime-player.json";
const windowFile = "slots/tracking-default/window-state/runtime-player.json";

// W2's 128 settings after validatePlan against W0 and the pinned changes.json.
export function verifyCandidate(entries) {
  const hashes = [...entries.keys()].sort().map(name => [name, digest(entries.get(name))]);
  check(digest(JSON.stringify(hashes)) === "ed9aaf4fd3036b2d134cef2ebae71a54547e1f81e30ba0f057643c559e5e5b17");
}

export function compareSwitch(api, expected, current, mode) {
  const { three } = readPlan(expected);
  if (mode === "2d") return compare(api, expected, current, true);
  check(mode === "3d");
  const switched = JSON.parse(expected.get(selection));
  switched.selectedModelId = three.modelId;
  check(same(JSON.parse(current.get(selection)), switched));

  // The legacy window may still mirror 2D. Choose the corresponding reference
  // for W3's window check only after validating the entire 3D selection above.
  const window = api.parseRuntimePlayerWindowStateDocument(JSON.parse(current.get(windowFile)));
  check(window.ok && !window.warningMessages.length);
  const mirrorsThree = same(window.document.stageView.transform, switched.framing[three.modelId]);
  const counts = mirrorsThree
    ? compare(api, new Map(expected).set(selection, current.get(selection)), current, true)
    : compare(api, expected, new Map(current).set(selection, expected.get(selection)), true);
  return { ...counts, selections: counts.selections + 1 };
}

export async function verify(args) {
  let phase = "setup";
  try {
    check(args.length === 1 && ["--2d", "--3d"].includes(args[0]));
    const mode = args[0].slice(2);
    const api = await readers();
    phase = "candidate";
    const expected = settings(candidate);
    verifyCandidate(expected);
    phase = "normal";
    const current = settings(join(process.env.APPDATA, "@private-2d-rigging-lab/runtime-player"));
    return { ok: true, mode, ...compareSwitch(api, expected, current, mode) };
  } catch {
    return { ok: false, phase };
  }
}

if (import.meta.main) {
  const result = await verify(process.argv.slice(2));
  console.log(JSON.stringify(result));
  if (!result.ok) process.exitCode = 1;
}
