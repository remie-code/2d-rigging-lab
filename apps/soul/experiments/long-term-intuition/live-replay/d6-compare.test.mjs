import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { overlap, render, replay, summary, trial } from "./d6-compare.mjs";

const doc = (start, rev = "a") => ({ revision: rev.repeat(64), start,
  source: "2026-12-23.md#L1-L6:S1-S6", excerpt: "test" });
const windows = [doc(0), doc(1), doc(6), doc(0, "b")];
const utterances = Array.from({ length: 10 }, (_, seq) => ({
  seq, venue: "stream", generation: 1, speaker: "you", roleId: "chappy",
  appendedAtMs: [0, 0, 0, 0, 0, 0, 0, 119999, 129999, 149999][seq], text: "test"
}));
const ranking = id => ({ ids: [id], values: [.8], z: [6], target: id, rank: 1 });

test("D6 overlap distinguishes file and offset", () => {
  assert.deepEqual(windows.map(w => overlap(windows[0], w)), [6, 5, 0, 0]);
});

test("only 8 rows under 120s are compared, sharing is isolated, repeats include 30s", async () => {
  const us = utterances.map(u => ({ ...u, appendedAtMs: u.seq < 3 ? u.seq * 20000 : Math.max(40000, u.appendedAtMs) }));
  const compare = sharing => replay(us, [7, 8, 9], windows, [ranking(0), ranking(1), ranking(1)], sharing);
  const base = await compare(false), shared = await compare(true);
  assert.equal(summary(base).accepted, 2);
  assert.equal(base[1].overlap, 5);
  assert.equal(shared[1].reason, "habituation");
  assert.equal(shared[2].reason, "habituation");
  assert.equal(summary(shared).accepted, 1);
  assert.equal(summary(shared).pass, 3);
  const at = async delta => replay([...us.slice(0, 8), { ...us[8], appendedAtMs: us[7].appendedAtMs + delta },
    ].map(u => u.seq === 1 ? { ...u, appendedAtMs: 35000 } : u), [7,8], windows, [ranking(0), ranking(1)], false);
  assert.equal((await at(30000))[1].overlap, 5);
  assert.equal((await at(30001))[1].overlap, 0);
  const exact = us.slice(0, 8);
  exact[7] = { ...exact[7], appendedAtMs: 120000 };
  assert.deepEqual(await replay(exact, [], windows, [], false), []);
});

test("5 turns are scored independently without a live occurrence", async () => {
  for (const n of [5, 8]) {
    const result = await trial({ row: ranking(0), turns: Array(n).fill("test") }, windows);
    assert.equal(result.matched, true);
    assert.equal(result.accepted, n === 5 ? null : true);
  }
});

test("local HTML treats text as data and filters gains and losses", () => {
  const hostile = "</script><img src=x>$&";
  const record = { id: 0, raw: 0, before: .8, after: .8, reason: "accepted", overlap: 0 };
  const runs = [0, 1, 2, 3].map(v => ({ name: "test", count: 1, v: v>>1,
    stats: {}, records: [{ ...record, reason: v ? "accepted" : "interval" }] }));
  const sample = [{ case: 0, label: "test", score: .8, turns: [hostile], matched: true, id: 0 }];
  const html = render({ runs, common: [7], turns: Array(8).fill(["12:00:00","you",hostile]),
    docs: [[doc(0)], [doc(0)]], examples: [sample, sample] });
  assert.ok(!html.includes(hostile));
  const elements = {};
  const getElementById = id => elements[id] ??= {
    selectedIndex: 0, innerHTML: "", add() {}, insertAdjacentHTML(_, value) { this.innerHTML += value; }
  };
  runInNewContext(html.split("<script>")[1].split("</script>")[0],
    { document: { getElementById }, Option: class {} });
  assert.ok(elements.events.innerHTML.includes("&lt;/script&gt;&lt;img src=x&gt;$&amp;"));
  elements.filter.selectedIndex = 1;
  elements.filter.onchange();
  assert.match(elements.status.textContent, /1地点/);
  elements.filter.selectedIndex = 2;
  elements.filter.onchange();
  assert.equal(elements.status.textContent, "該当なし");
});
