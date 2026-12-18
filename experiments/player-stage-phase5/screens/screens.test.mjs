import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { run } from "./capture.mjs";
import { windows } from "./reference.mjs";
import { assess } from "./compare.mjs";

const controls = {
  characters: [779, 75, 201], tracking: [930, 491, 50], motion: [464, 187, 411],
  framing: [830, 502, 148], outputs: [930, 180, 50], diagnostics: [769, 135, 210],
  partner: [547, 187, 432]
};

function scene(id, { scale = 1, broken = false, compact = false } = {}) {
  const main = id === "host" || id === "cohost";
  const size = compact ? [820, 560] : windows[id].size;
  const nav = compact ? 208 : 260;
  const order = ["characters", "tracking", "motion", "framing", "outputs", "diagnostics"];
  const action = controls[id] ?? [15, 217, 234];
  const isPrimary = ["host", "characters", "framing", "diagnostics"].includes(id);
  const markup = main ? `
    <div id="body"><div id="identity">テスト人物</div><div id="status">接続状態</div>
    ${id === "host" ? '<button id="action">正面合わせ</button>' : ""}</div>
    <div id="footer"><button id="stage">表示</button></div>` : `
    <div id="nav"><div id="selected">選択中</div><button id="stage">表示</button></div>
    <div id="body"><div id="heading">見出し</div><button id="action">操作</button></div>`;
  const html = `<!doctype html><meta charset=utf-8><style>
    *{box-sizing:border-box;margin:0;border:0;color:#f6f7fa;font:16px system-ui}
    div,button{position:absolute;padding:0;background:transparent}
    #title,#footer,#nav{background:#252830}
    #title{width:100%;height:40px}
    #body{inset:40px 0 ${main ? 54 : 0}px ${main ? 0 : nav}px;background:#14161b}
    #identity{width:100%;height:108px}
    #status{top:108px;width:100%;height:54px}
    #footer{bottom:0;width:100%;height:54px}
    #nav{inset:40px auto 0 0;width:${nav}px}
    #selected{left:8px;right:8px;top:${208 + (id === "partner" ? 1 : order.indexOf(id)) * 51}px;
      height:44px;color:#58edc6;background:#22463f}
    #heading{top:32px;left:${compact ? 16 : 28}px;font-size:28px}
    #stage{right:14px;width:140px;height:34px;bottom:${main ? 10 : 22}px}
    #action{position:fixed;left:${action[0] - (compact ? 180 : 0)}px;top:${action[1]}px;
      width:${action[2]}px;height:${main ? 48 : 34}px;background:${isPrimary ? "#58edc6" : "#252830"};color:#14161b}
    ${broken ? "#nav{width:280px}#selected{top:0;color:red}#body{background:red;overflow:hidden}#title{height:48px}#action{position:absolute;left:-16px;top:32px}#stage{bottom:-8px}" : ""}
  </style><div id="title">合成</div>${markup}<script src="/assets/ready.js"></script>`;
  const entry = main ? "/control/index.html" : "/settings/index.html";
  const files = new Map([
    [entry, { contentType: "text/html", body: html }],
    ["/assets/ready.js", { contentType: "text/javascript", body:
      "window.runtimePlayer.windows.getContext().then(c=>document.body.dataset.ready=c.surface)" }]
  ]);
  return {
    id, scale, size, files, state: broken ? "異常を注入" : "標準",
    install: data => { window.runtimePlayer = { windows: { getContext: async () => data } }; },
    prepare: async page => {
      assert.equal(new URL(page.url()).pathname, entry);
      await page.locator(`body[data-ready="${main ? "control" : "settings"}"]`).waitFor({
        state: "attached", timeout: 3000
      });
    },
    selectors: Object.fromEntries(Object.keys(windows[id].rects).map(key => [key, "#" + key]))
  };
}

test("isolated screenshots, CSS and raster comparison against eight mockups", async () => {
  const cases = Object.keys(windows).map(id => scene(id));
  cases.push(scene("host", { scale: 1.25 }), scene("characters", { scale: 1.5, compact: true }),
    scene("characters", { broken: true }));
  const { rows, out } = await run(cases, { synthetic: true });
  console.log(out);
  for (const row of rows.slice(0, -1)) {
    assert.deepEqual(row.issues, [], row.id + " " + row.issues);
    assert.equal(row.colors.body, "#14161b");
    assert.equal(row.deltas.title.rgb, Math.max(
      ...[1, 3, 5].map(i => Math.abs(parseInt(row.ref.colors.title.slice(i, i + 2), 16) -
        parseInt("252830".slice(i - 1, i + 1), 16)))));
    assert.ok(row.ref.colors.body !== row.ref.colors.title);
  }
  assert.deepEqual(rows[9].pixels, [550, 415]);
  assert.deepEqual(rows[10].pixels, [1230, 840]);
  assert.equal(new Set(rows.map(r => r.ref.sha256)).size, 8);
  assert.equal(rows.length, 12);
  const bad = rows.at(-1);
  for (const issue of ["DIP nav", "DIP title", "overlap heading/action", "ancestor-clips action",
    "text selected", "viewport stage", "background body", "shift selected", "shift action", "document-scroll"])
    assert.ok(bad.issues.includes(issue), issue + " not found in " + bad.issues);
  assert.equal(bad.colors.body, "#ff0000");
  assert.ok(bad.deltas.body.rgb > 200);
  // Compare without a prior state or CSS clipping to exercise independent containment checks.
  const invalid = (source, positions) => {
    const row = structuredClone(source);
    row.issues = [];
    Object.assign(row.rects, positions);
    if (row.styles.heading) row.styles.heading.font = "2px";
    assess(row, [], row.viewport, row.scale);
    return row.issues;
  };
  const collision = invalid(rows[0], { action: [220, 212, 200, 44], stage: [220, 212, 200, 44] });
  assert.ok(collision.includes("outside footer/stage") && collision.includes("overlap action/stage"));
  assert.ok(invalid(rows[0], { action: [220, 270, 200, 44] }).includes("outside body/action"));
  const outside = invalid(rows[2], {
    selected: [280, 45, 120, 44], stage: [280, 550, 160, 44],
    heading: [288, 25, 100, 34], action: [240, 125, 200, 44]
  });
  for (const issue of ["outside nav/selected", "outside nav/stage", "outside body/heading",
    "outside body/action", "heading-font"]) assert.ok(outside.includes(issue), issue);
  const html = await readFile(join(out, "index.html"), "utf8");
  assert.match(html, /合成画面/);
  assert.equal(html.match(/<section>/g).length, rows.length);
  assert.match(html, /overlap heading\/action/);
  for (const [, path] of html.matchAll(/<img [^>]*src="([^"]+)"/g))
    assert.equal((await readFile(join(out, path))).toString("ascii", 1, 4), "PNG");
});
