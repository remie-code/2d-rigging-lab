import test from "node:test";
import assert from "node:assert/strict";
import {
  createSettingsNotifications, notificationCopyText
} from "../src/cockpit/ui/settings/notifications.mjs";

test("hover and focus hold the remaining time independently", t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const store = createSettingsNotifications();
  const states = [];
  const unsubscribe = store.subscribe(state => states.push(state));
  store.report({ operation: "chatConnect" });
  t.mock.timers.tick(4500);
  store.pause("hover");
  store.pause("focus");
  store.resume("hover");
  t.mock.timers.tick(10000);
  store.resume("focus");
  t.mock.timers.tick(1499);
  assert.ok(store.getSnapshot().toast);
  unsubscribe();
  t.mock.timers.tick(1);
  assert.equal(store.getSnapshot().toast, null);
  assert.equal(states.length, 1);
  assert.equal(store.getSnapshot().records.length, 1);
});

test("retries share one toast, selection and simultaneous events keep independent identities", () => {
  const store = createSettingsNotifications({ now: () => 7000 });
  const failure = { operation: "chatConnect", status: 409 };
  const first = store.report(failure);
  const retry = store.report(failure);
  assert.equal(store.getSnapshot().toast.count, 2);
  store.pause("focus");
  const other = store.report({ operation: "memoryRecord", code: "busy" });
  assert.equal(store.getSnapshot().toast.id, retry.id);
  assert.ok(store.showDetails(retry.id));
  assert.equal(store.getSnapshot().toast.id, other.id);
  store.dismiss();
  store.report(failure);
  assert.equal(store.getSnapshot().selectedId, retry.id);
  assert.equal(store.showDetails("missing"), false);
  store.returnFromDetails();
  assert.equal(store.getSnapshot().selectedId, null);
  assert.equal(store.getSnapshot().records.length, 4);
  assert.ok(store.showDetails(first.id));
  assert.notEqual(first.id, retry.id);
  store.dismiss();
});

test("free text, settings, forged copy payload and prototype names cannot enter records", () => {
  const store = createSettingsNotifications({ now: () => 1000 });
  const secret = "https://secret.invalid/?token=123 password ロールの指示";
  for (const value of [secret, "__proto__", "constructor", [secret], { message: secret }]) {
    const record = store.report({
      operation: value, code: value, status: value, atMs: value, message: secret,
      settings: { token: secret }, attempt: value, delayMs: value, silent: true
    });
    assert.equal(notificationCopyText(record), "1970-01-01T00:00:01.000Z / 設定の変更 / 原因の情報なし");
    assert.equal(notificationCopyText({ ...record, cause: secret }), "");
    assert.ok(Object.isFrozen(record));
  }
  const record = store.report({ operation: "chatConnect", code: "network", status: 503, error: secret });
  assert.match(notificationCopyText(record), /YouTube 接続 .*通信エラー .*HTTP 503/);
  assert.ok(!JSON.stringify(store.getSnapshot()).includes(secret));
  store.dismiss();
});

test("one record per chat diagnostic payload, other events stay on the old feed path", () => {
  const store = createSettingsNotifications();
  for (const kind of ["notLive", "ended", "extractFailed", "network", "internalError"]) {
    const data = { kind, atMs: 42, attempt: 2, delayMs: 900, message: "private" };
    const record = store.reportChatDiagnostic(data);
    assert.equal(record, store.reportChatDiagnostic(data));
    assert.equal(record.atMs, 42);
    assert.match(record.cause, /試行 2 回 .*待ち時間 900 ms/);
    assert.doesNotMatch(notificationCopyText(record), /private|原因の情報なし/);
    assert.notEqual(store.reportChatDiagnostic({ ...data }).id, record.id);
  }
  assert.equal(store.reportChatDiagnostic({ kind: "commentRejected" }), null);
  assert.equal(store.reportChatDiagnostic({ kind: "other" }), null);
  assert.equal(store.getSnapshot().records.length, 10);
  assert.equal(store.getSnapshot().toast, null);
});
