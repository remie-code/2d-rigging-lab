// @ts-check
import assert from "node:assert/strict";
import fs, { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { resolveDirectAudioMaxSeconds } from "./cockpit-direct-audio-settings.mjs";
import { createFileSettingsStore } from "./cockpit-settings-store.mjs";
import { mergeStreamPrepSnapshot, settingsFromSnapshot } from "./ui/app.mjs";
import { directAudioToggleView } from "./view-logic/settings.mjs";

test("既存の保存形式で両方 OFF、配信と Discord の選択を個別に再起動で復元する", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "cockpit-direct-audio-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "settings.json");
  const oldSettings = { sttEngine: "haas", discordChannelId: "123", custom: { keep: true } };
  const open = () => createFileSettingsStore({ path });
  assert.deepEqual(open().getDirectAudioSettings(), { stream: false, discord: false });
  open().setDirectAudioEnabled("stream", true);
  assert.deepEqual(open().getDirectAudioSettings(), { stream: true, discord: false });
  writeFileSync(path, JSON.stringify(oldSettings));
  assert.deepEqual(open().getDirectAudioSettings(), { stream: false, discord: false });
  open().setDirectAudioEnabled("stream", true);
  assert.deepEqual(open().getDirectAudioSettings(), { stream: true, discord: false });
  open().setDirectAudioEnabled("discord", true);
  open().setDirectAudioEnabled("stream", false);
  assert.deepEqual(open().getDirectAudioSettings(), { stream: false, discord: true });
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), {
    ...oldSettings, streamDirectAudioEnabled: false, discordDirectAudioEnabled: true
  });
});

test("無効な保存値を OFF として読み、無効な更新や I/O 失敗を成功扱いにしない", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "cockpit-direct-audio-invalid-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "settings.json");
  const invalid = JSON.stringify({ streamDirectAudioEnabled: "true", discordDirectAudioEnabled: 1 });
  writeFileSync(path, invalid);
  const store = createFileSettingsStore({ path });
  assert.deepEqual(store.getDirectAudioSettings(), { stream: false, discord: false });
  assert.throws(() => store.setDirectAudioEnabled("stream", /** @type {any} */ ("true")), TypeError);
  assert.throws(() => store.setDirectAudioEnabled(/** @type {any} */ ("invalid"), true), TypeError);
  assert.equal(readFileSync(path, "utf8"), invalid);
  store.setDirectAudioEnabled("stream", true);
  assert.deepEqual(store.getDirectAudioSettings(), { stream: true, discord: false });
  assert.equal(JSON.parse(readFileSync(path, "utf8")).discordDirectAudioEnabled, 1);
  assert.throws(() => createFileSettingsStore({ path: dir }).setDirectAudioEnabled("stream", true));
});

test("読めない設定と JSON オブジェクト以外の設定は元の内容を保つ", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "cockpit-direct-audio-read-error-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "settings.json");
  const store = createFileSettingsStore({ path });
  for (const original of ["{", "null", "[]", "true", '"value"']) {
    writeFileSync(path, original);
    assert.throws(() => store.setDirectAudioEnabled("stream", true));
    assert.equal(readFileSync(path, "utf8"), original);
  }

  const original = JSON.stringify({ sttEngine: "haas", discordDirectAudioEnabled: true });
  writeFileSync(path, original);
  const read = fs.readFileSync;
  const error = Object.assign(new Error("read failed"), { code: "EIO" });
  const mock = t.mock.method(fs, "readFileSync", (...args) => {
    if (args[0] === path) throw error;
    return Reflect.apply(read, fs, args);
  });
  syncBuiltinESMExports();
  try {
    assert.throws(() => store.setDirectAudioEnabled("stream", true), error);
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(readFileSync(path, "utf8"), original);
  assert.deepEqual(readdirSync(dir), ["settings.json"]);
});

test("一時ファイルへの部分書き込みや置換に失敗すると元設定を保ち、一時ファイルを片付ける", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "cockpit-direct-audio-write-error-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "settings.json");
  const original = JSON.stringify({ sttEngine: "haas", discordDirectAudioEnabled: true });
  writeFileSync(path, original);
  const store = createFileSettingsStore({ path });
  const write = fs.writeFileSync;
  const rename = fs.renameSync;
  const error = Object.assign(new Error("write failed"), { code: "EIO" });
  const mockWrite = () => t.mock.method(fs, "writeFileSync", (file, ...args) => {
    if (typeof file === "number") {
      write(file, "{");
      throw error;
    }
    return Reflect.apply(write, fs, [file, ...args]);
  });
  const mockRename = () => t.mock.method(fs, "renameSync", (source, destination) => {
    if (destination === path) throw error;
    return rename(source, destination);
  });

  for (const mockFs of [mockWrite, mockRename]) {
    const mock = mockFs();
    syncBuiltinESMExports();
    try {
      assert.throws(() => store.setDirectAudioEnabled("stream", true), error);
    } finally {
      mock.mock.restore();
      syncBuiltinESMExports();
    }
    assert.equal(readFileSync(path, "utf8"), original);
    assert.deepEqual(readdirSync(dir), ["settings.json"]);
  }
  assert.equal(store.setDirectAudioEnabled("stream", true), true);
  assert.deepEqual(store.getDirectAudioSettings(), { stream: true, discord: true });
  assert.deepEqual(readdirSync(dir), ["settings.json"]);
});

test("外部設定は保持タイマーの範囲内の正の整数秒を採用し、無効値は 180 秒", () => {
  for (const value of [undefined, "", " ", "0", "-1", "1.5", "1e3", "0x10", "Infinity", "2147484", "9007199254741"]) {
    assert.equal(resolveDirectAudioMaxSeconds(value), 180, String(value));
  }
  assert.equal(resolveDirectAudioMaxSeconds(" 240 "), 240);
  assert.equal(resolveDirectAudioMaxSeconds("1"), 1);
  assert.equal(resolveDirectAudioMaxSeconds("2147483") * 1000, 2_147_483_000);
});

test("有効設定を保持して非対応モデルを表示し、遅れた保存応答による巻き戻りを防ぐ", () => {
  const streamPrep = { directAudio: { stream: true, discord: false } };
  const supported = settingsFromSnapshot({ streamPrep, streamPrepRevision: 1, directAudioSupported: true });
  const unsupported = mergeStreamPrepSnapshot(supported, {
    streamPrep, streamPrepRevision: 2, directAudioSupported: false
  });
  assert.equal(mergeStreamPrepSnapshot(unsupported, supported), unsupported);
  const view = directAudioToggleView(unsupported.streamPrep.directAudio.stream, unsupported.directAudioSupported);
  assert.equal(view.checked, true);
  assert.match(view.text, /音声を送りません.*GPT-6.3 Astra/);
  assert.equal(directAudioToggleView(unsupported.streamPrep.directAudio.discord, false).checked, false);

  const back = mergeStreamPrepSnapshot(unsupported, {
    streamPrep, streamPrepRevision: 3, directAudioSupported: true
  });
  assert.deepEqual(directAudioToggleView(back.streamPrep.directAudio.stream, back.directAudioSupported), {
    checked: true, text: "会話の推論に音声を送ります。"
  });
  assert.match(directAudioToggleView(back.streamPrep.directAudio.discord, true).text, /OFF/);
  assert.match(directAudioToggleView(undefined, settingsFromSnapshot({ directAudioSupported: "true" }).directAudioSupported).text, /確認できません/);
});
