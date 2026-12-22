import { createSettingsNotifications } from "./ui/settings/notifications.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createConversationInstructionController } from "./view-logic/conversation-instruction.mjs";

test("instruction failures omit local and stale responses and never pass the body or draft", async () => {
  const failures = [];
  const controller = createConversationInstructionController({
    onFailure: failure => failures.push(failure),
    fetchImpl: async (_path, init) => {
      if (init?.method === "DELETE") throw new Error("private");
      return Response.json({ error: "private" }, { status: 503 });
    }
  });
  const stale = controller.load("trial");
  await controller.load("trial");
  assert.equal((await stale).stale, true);
  assert.equal((await controller.save("trial")).local, true);
  controller.edit("trial", "private draft");
  await controller.save("trial");
  await controller.reset("trial");
  assert.deepEqual(failures, [
    { operation: "instructionLoad", status: 503 },
    { operation: "instructionSave", status: 503 },
    { operation: "instructionReset", code: "request" }
  ]);
});

test("fire refusals use fixed labels only in the corresponding operation", () => {
  const notifications = createSettingsNotifications();
  const cause = (operation, code, status) => notifications.report({ operation, code, status, silent: true }).cause;
  for (const operation of ["fire", "fireVision"]) {
    for (const code of ["empty-window", "ears-not-running", "killed", "disposed", "killed-inflight", "error",
      "empty-reply", "turn-interrupted", "ng-blocked", "stream-not-open", "not-in-vc"]) {
      assert.notEqual(cause(operation, code, 200), "原因の情報なし");
    }
    assert.equal(cause(operation, "fire not available", 503), "返事の機能を利用できません ・ HTTP 503");
  }
  assert.equal(cause("settings", "error", 200), "原因の情報なし");
});
