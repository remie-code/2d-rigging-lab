// Entry point for the disposable Electron process.
import { app } from "electron";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { launchStage, until } from "../../player-2d-spout/stage-launch.mjs";

async function main() {
  const config = JSON.parse(readFileSync("stage.json"));
  const { control, api, children } = await launchStage(config);
  await until("autonomous Spout", async () => {
    const status = await api("outputs.getStatus");
    assert.equal(status.browser.enabled, false);
    assert.equal(status.senderName, config.name);
    assert.notEqual(status.spout2.state, "error");
    const selection = (await api("characters.read")).status;
    return status.browser.state === "stopped" && status.spout2.state === "running" &&
      selection.displayedKind === "2d" && selection.displayedModelId === "partner" && !selection.loading;
  });
  assert.equal(children.length, 1);
  writeFileSync("ready", "ok", { flag: "wx" });
  const deadline = Date.now() + 180000;
  let samples = 0;
  while (!existsSync("stop")) {
    assert(Date.now() < deadline);
    assert.equal((await api("outputs.getStatus")).spout2.state, "running");
    assert.equal(children[0].exitCode, null);
    samples++;
    await wait(1000);
  }
  app.once("will-quit", () => {
    if (children[0].exitCode === 0 && samples > 0) writeFileSync("released", "ok", { flag: "wx" });
  });
  control.close();
}
main().catch(error => {
  writeFileSync("failed", String(error.stack), { flag: "wx" });
  app.exit(1);
});
