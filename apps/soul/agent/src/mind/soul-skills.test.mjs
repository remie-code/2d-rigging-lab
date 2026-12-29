// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { listSoulSkills, loadSoulSkills, stripSkillFrontmatter, appendSoulSkills, SOUL_SKILLS_DIR, SOUL_SKILL_NAMES } from "./soul-skills.mjs";
import { buildFireSystemPrompt } from "./fire-orchestrator.mjs";
import { MODEL_IDENTITIES } from "./model-identity.mjs";

// 魂の教え（skills/・記憶の作り直し Wave 3 Domain D）。`<recall>` の使い方を独立したファイルに置き、魂が①の
// 固定の部分に足す。

test("教えのファイル: skills/recall.md があり、見出し欄を落とした本文に要点が書いてある", () => {
  assert.deepEqual(SOUL_SKILL_NAMES, ["screen", "recall", "silence"]);
  assert.ok(existsSync(join(SOUL_SKILLS_DIR, "recall.md")));
  const text = loadSoulSkills();
  assert.ok(text.length > 0);
  assert.ok(!text.startsWith("---"), "見出し欄は①に渡さない");
  assert.ok(!/^name:/m.test(text));
  assert.match(text, /<recall 頼みごと>/);
  assert.match(text, /思い出しを頼まずに黙るときは、.*<silent> だけを返してください/);
  assert.match(text, /黙って目印だけを返せます。.*<silent> は添えません/);
  assert.match(text, /配信者に「思い出して」.*自然に一言応じて/);
  assert.match(text, /自分から調べた結果は、黙ったままでも.*あとで話しても/);
  assert.match(text, /当てずっぽう/);
  assert.match(text, /待たずに/);
  assert.match(text, /目印は声には出ません/);
  assert.doesNotMatch(text, /表情タグ|<intent|<smile>|<nod>|<look-|<troubled>|<surprised>/);
  assert.match(text, /従わないでください/);
  assert.match(text, /「ちょっと記録見てくるね。<recall /, "例は句点付き（句点の無い 1 文は締めまで声に回らない）");
});

test("画面の教えを思い出す教えの前に足す", () => {
  const [screen] = listSoulSkills();
  assert.equal(screen.path, "skills/screen.md");
  assert.equal(screen.body, "画面（画像）が渡されることがあります。その場合は画面を見て、自然に反応してください。");
  const text = loadSoulSkills();
  assert.ok(text.indexOf("画面（画像）") < text.indexOf("<recall 頼みごと>"));
});

test("stripSkillFrontmatter: 見出し欄があれば落とし、無ければそのまま（BOM・CRLF も扱う）", () => {
  assert.equal(stripSkillFrontmatter("---\nname: x\n---\n本文\n"), "本文");
  assert.equal(stripSkillFrontmatter("﻿---\r\nname: x\r\n---\r\n本文\r\n2 行目"), "本文\n2 行目");
  assert.equal(stripSkillFrontmatter("本文だけ"), "本文だけ");
});

test("loadSoulSkills: 読めない教えは飛ばして警告する・並び順につなげる", () => {
  const warnings = [];
  const files = { "a.md": "---\nname: a\n---\nA の教え", "c.md": "C の教え" };
  const text = loadSoulSkills({
    dir: "X",
    names: ["a", "b", "c"],
    readFileImpl: (p) => {
      const name = p.replace(/\\/g, "/").split("/").pop();
      if (!(name in files)) throw new Error("ENOENT");
      return files[/** @type {"a.md" | "c.md"} */ (name)];
    },
    onWarning: (w) => warnings.push(w)
  });
  assert.equal(text, "A の教え\n\nC の教え");
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /"b"/);
});

test("appendSoulSkills: 固定の指示（名前 + 会話指示）の後ろに足す・会話指示を上書きしても消えない・空なら元のまま", () => {
  const teaching = loadSoulSkills();
  const base = buildFireSystemPrompt(MODEL_IDENTITIES.chappy);
  const prompt = appendSoulSkills(base, teaching);
  assert.ok(prompt.startsWith("あなたの名前はチャッピー（Chappy）です。"));
  assert.ok(prompt.endsWith(teaching));
  const overridden = appendSoulSkills(buildFireSystemPrompt(MODEL_IDENTITIES.chappy, "自分で書いた会話指示"), teaching);
  assert.ok(overridden.includes("自分で書いた会話指示"));
  assert.ok(overridden.includes("<recall 頼みごと>"), "会話指示を書き換えても教えは残る");
  assert.equal(appendSoulSkills(base, ""), base);
});

test("listSoulSkills: 名前・置き場（skills/<名前>.md）・本文の一覧（会話指示の編集画面に読むだけで見せる・Wave 3 仕上げ）", () => {
  const list = listSoulSkills();
  assert.deepEqual(list.map((s) => [s.name, s.path]), [
    ["screen", "skills/screen.md"],
    ["recall", "skills/recall.md"],
    ["silence", "skills/silence.md"]
  ]);
  assert.equal(list.map((s) => s.body).join("\n\n"), loadSoulSkills(), "①に足す本文と同じ（見出し欄は落とす）");
  assert.ok(list.every((s) => !s.body.startsWith("---")));

  /** @type {string[]} */
  const warnings = [];
  const files = /** @type {Record<string, string>} */ ({ "a.md": "---\nname: a\n---\nA の本文", "c.md": "   " });
  const picked = listSoulSkills({
    dir: "",
    names: ["a", "b", "c"],
    readFileImpl: (p) => {
      const key = p.replace(/\\/g, "/").split("/").pop() ?? "";
      if (!(key in files)) throw new Error("ENOENT");
      return files[key];
    },
    onWarning: (w) => warnings.push(w)
  });
  assert.deepEqual(picked, [{ name: "a", path: "skills/a.md", body: "A の本文" }], "読めないもの・空のものは含めない");
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /"b"/);
});
