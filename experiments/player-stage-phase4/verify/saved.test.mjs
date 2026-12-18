import test from "node:test";
import assert from "node:assert/strict";
import { inventory, output, selection } from "./saved.mjs";

test("candidate defaults apply only to absent route settings", () => {
  const fail = code => () => { throw Object.assign(new Error(), { code }); };
  assert.equal(output(".", "browser", fail("ENOENT")), "default-on");
  assert.equal(output(".", "spout2", fail("ENOENT")), "default-off");
  assert.equal(output(".", "browser", () => ({ version: 1, enabled: false })), "saved-off");
  assert.equal(output(".", "spout2", () => ({ version: 1, enabled: true })), "saved-on");
  assert.throws(() => output(".", "browser", fail("EACCES")));
  assert.throws(() => output(".", "browser", () => ({ version: 1, enabled: 1 })));
});

const ini = file => `\ufeff[Basic]\r\nSceneCollectionFile=${file}\r\nSceneCollection=sample\r\n[BasicWindow]\r\nPreviewProgramMode=false`;
test("agree on the single file with or without extension, reject ambiguity and traversal", () => {
  const selected = selection(ini("sample.json"), ini("sample"));
  assert.equal(selected.file, "sample.json");
  assert.equal(selected.matches("sample"), true);
  assert.equal(selected.matches("other"), false);
  for (const file of ["../sample", "..\\sample", "a:b", '"sample"', ""]) {
    assert.throws(() => selection(ini(file), ini(file)));
  }
  assert.throws(() => selection(ini("sample"), ini("different")));
  assert.throws(() => selection(ini("sample") + "\n" + ini("sample"), ini("sample")));
});

const item = (source_uuid, visible = true) => ({ source_uuid, visible });
const source = (uuid, id, settings) => ({ uuid, name: "private-" + uuid, id, settings, enabled: true });
function fixture() {
  const config = (preferredPort, value, kind = "browser-source") => ({
    preferredPort, token: value.repeat(25), schemaVersion: `runtime-player-${kind}-config-v1`
  });
  const player = {
    tracking: config(17308, "a"), autonomous: config(17309, "b"),
    channel: config(17310, "c", "control-channel")
  };
  player.cockpit = "ws://127.0.0.1:17310/channel?token=" + player.channel.token;
  const browser = (uuid, config) => source(uuid, "browser_source", {
    url: `http://127.0.0.1:${config.preferredPort}/stage?token=${config.token}`
  });
  const obs = {
    current_scene: "private-A", current_program_scene: "private-B",
    scene_order: [{ name: "private-B" }, { name: "private-A" }],
    sources: [
      source("A", "scene", { items: [item("T"), item("S"), item("U")] }),
      source("B", "scene", { items: [item("S", false), item("T")] }),
      source("S", "spout_capture", { spoutsenders: "RiggingLab-Stage-remie-phase3", compositemode: 4 }),
      browser("T", player.tracking), browser("U", player.autonomous)
    ]
  };
  return { obs, player };
}

test("saved order, program, visible overlap and credentials are separate, with no identifying output", () => {
  const { obs, player } = fixture();
  obs.sources[3].settings.url += " ";
  const result = inventory(obs, player);
  assert.equal(result.rows[0].program, true);
  assert.equal(result.rows[1].current, true);
  assert.equal(result.overlap.both, 1);
  assert.equal(result.overlap.browserOnly, 1);
  assert.equal(result.definitions[0].explicit, "trial");
  assert.equal(result.definitions[0].compositeMode, 4);
  assert.equal(result.definitions[1].outerWhitespace, true);
  assert.ok(result.definitions.slice(1).every(item => item.matches));
  assert.ok(result.cockpit.matches && result.separateCredentials);
  assert.doesNotMatch(JSON.stringify(result), /private-|[abc]{25}|127\.0\.0\.1|token=/);
});

test("wrong slot, invalid route, duplicate parameters and credentials cannot pass", () => {
  const { obs, player } = fixture();
  const browser = obs.sources[3].settings;
  const original = browser.url;
  for (const url of [original + "&token=x", original.replace("/stage", "/other"),
    original.replace(player.tracking.token, player.autonomous.token), original.replace("http:", "https:")]) {
    browser.url = url;
    assert.equal(inventory(obs, player).definitions[1].matches, false);
  }
  player.cockpit = original;
  assert.equal(inventory(obs, player).cockpit.matches, false);
  player.tracking.token = "";
  assert.throws(() => inventory(obs, player));
});

test("skip group backups, propagate hidden parents, count repeated references, reject cycles", () => {
  const { obs, player } = fixture();
  obs.groups = [source("group", "group", { items: [item("A")] })];
  const items = obs.sources[1].settings.items;
  items.push(item("group", false), { ...item("S"), group_item_backup: true });
  const result = inventory(obs, player);
  assert.equal(result.overlap.duplicateScenes, 0);
  assert.equal(result.rows[0].items.length, 5);
  assert.equal(result.rows[0].items.at(-1).visible, false);
  items[2].visible = true;
  assert.equal(inventory(obs, player).overlap.duplicateScenes, 1);
  obs.sources[0].settings.items.push(item("B"));
  assert.throws(() => inventory(obs, player));
});

test("unknown sender does not qualify and malformed values do not become identifiers", () => {
  const { obs, player } = fixture();
  obs.sources[2].settings.spoutsenders = "private-other";
  obs.sources[0].settings.items[0].pos = { x: "private-value", y: 10 };
  const result = inventory(obs, player);
  assert.equal(result.otherSpout, 1);
  assert.equal(result.overlap.both, 0);
  assert.doesNotMatch(JSON.stringify(result), /private/);
});
