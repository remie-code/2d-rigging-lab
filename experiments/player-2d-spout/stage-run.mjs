import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { electronLaunch, prepareStage } from "./stage-setup.mjs";
import { occupy, receive } from "./stage-probe.mjs";

const config = prepareStage();
const launch = electronLaunch(config, "stage-main.mjs");
const results = [];
let hash, port, modelId;
for (const [index, saved] of [[true, true], [false, true], [false, false], [true, false], [true, false]].entries()) {
  console.log("Starting trial", index);
  const result = spawnSync(launch.exe, launch.args, {
    ...launch.options, env: { ...launch.options.env, STAGE_TRIAL: String(index) }
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0);
  const { events, pid } = JSON.parse(readFileSync(join(config.dir, "trial-" + index + ".json")));
  const last = events.at(-1);
  assert(last.willQuit);
  assert(last.children.every(child => child.code === 0 || (index === 0 && child.code === 1)));
  assert.equal(last.children.length, [2, 1, 1, 0, 0][index]);
  if (index === 0) assert.deepEqual(last.children.map(c => c.code), [1, 0]);
  const selected = events.find(row => row.modelId);
  modelId ??= selected.modelId;
  assert.equal(selected.modelId, modelId);
  for (const event of events.filter(row => row.urlHash && !row.fallback)) {
    hash ??= event.urlHash;
    port ??= event.port;
    assert.equal(event.urlHash, hash);
    assert.equal(event.port, port);
  }
  for (const [i, kind] of ["browser", "spout2"].entries()) {
    const file = join(config.slot, "outputs", kind + ".json");
    if (index === 0 && kind === "browser") assert(!existsSync(file));
    else assert.deepEqual(JSON.parse(readFileSync(file)), { version: 1, enabled: saved[i] });
  }
  const release = await occupy(port);
  await release();
  await receive(config, "quit-" + index, true);
  const restored = events.find(row => row.status).status;
  results.push({ index, pid, restored: [restored.browser.enabled, restored.spout2.enabled], saved,
    portReleased: port, senderReleased: true, children: last.children });
  writeFileSync(join(config.dir, "results.json"), JSON.stringify({ modelId, hash, results }, null, 2));
  console.log(results.at(-1));
}
