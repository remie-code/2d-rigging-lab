// Exercise the generated file:// page in Chrome. No server, network, model, or GPU is needed.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const { chromium } = createRequire(new URL("../../../../apps/editor/package.json", import.meta.url))("@playwright/test");
const work = resolve(process.argv[2] ?? "tmp/chappy-w5-d");
const preview = process.argv.includes("--preview");
const shots = resolve(work, "encode/screens");
await mkdir(shots, { recursive: true });
const catalog = JSON.parse(await readFile(new URL("../../catalog/takes.json", import.meta.url), "utf8"));
const browser = await chromium.launch({ channel:"chrome", args:["--disable-gpu"] });
try {
  const page = await browser.newPage({ viewport:{width:1440, height:900} });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(10000);
  const url = pathToFileURL(resolve(work, "review/index.html")).href;
  await page.goto(url);
  const video = page.locator("video");
  await video.evaluate(v => {
    v.addEventListener("loadstart", () => { delete v.dataset.rendered; });
    function record(_, metadata) {
      v.dataset.rendered = Math.round(metadata.mediaTime * 40);
      v.requestVideoFrameCallback(record);
    }
    v.requestVideoFrameCallback(record);
  });
  async function pausedAt(file, f) {
    await page.waitForFunction(([file, frame]) => {
      const v = document.querySelector("video");
      return v.currentSrc.endsWith("/" + file) && v.paused && !v.seeking && v.readyState >= 2
        && +v.dataset.rendered === frame && +document.querySelector("#track").value === frame;
    }, [file, f]);
  }
  const ids = () => page.locator("nav button").evaluateAll(buttons => buttons.map(b => b.dataset.id));
  const initial = await ids();
  const rows = catalog.filter(r => initial.includes(String(r.id).padStart(2,"0")));
  assert.ok(initial.length > 0);
  assert.deepEqual(initial, rows.map(r => String(r.id).padStart(2,"0")));
  if (!preview) {
    assert.equal(rows.length, 52);
    assert.match(await page.textContent("#stats"), /44 演技.*52 本.*63 組/);
  }
  await page.waitForFunction(() => document.querySelector("video").currentTime > .04);
  await page.click('[data-rate="0.5"]');
  for (const [index, id] of initial.entries()) {
    const row = rows[index];
    const count = ({10:320,11:320,19:400,34:320,45:320})[row.id] || row.frames;
    await page.click('[data-id="' + id + '"]');
    assert.equal(await page.textContent("#ids"), "演技ID　" + row.performanceId + "　→　クリップID　" + row.clipId);
    if (row.targets.length > 1) assert.match(await page.textContent("#note"), /ゲームを注視先/);
    const point = Math.round(parseFloat(await page.textContent("#point")) * 40);
    await page.click("#point");
    for (const view of ["p","s","f"]) {
      const file = id + "-" + view + ".mp4";
      await page.click('[data-view="' + view + '"]');
      await pausedAt(file, point);
      assert.equal(await page.locator("#direct").getAttribute("href"), file);
      const [frames, muted, rate] = await video.evaluate(v => [Math.round(v.duration*40),v.muted,v.playbackRate]);
      assert.deepEqual([frames, muted, rate], [count,true,.5]);
      if (["01","10","19","20","34","45","47","49","52"].includes(id)) {
        await page.screenshot({path:resolve(shots, id + "-" + view + ".png")});
      }
      await page.click("#next");
      await pausedAt(file, point+1);
      await page.click("#back");
      await pausedAt(file, point);
    }
    console.log(id, "3 views OK at", point);
  }

  for (const t of ["game","partner","viewers"]) {
    await page.selectOption("#target", t);
    const expected = rows.filter(row => row.targets.includes(t)).map(r => String(r.id).padStart(2,"0"));
    assert.deepEqual(await ids(), expected);
    assert.equal(await page.textContent("#count"), expected.length + " 本　／　" + expected.length + " 組");
  }
  await page.click("#reset");
  await page.fill("#query", "no-such-clip");
  assert.ok(await page.isVisible("#empty"));
  assert.ok(await video.evaluate(v => v.paused));
  await page.fill("#query", initial[0]);
  assert.deepEqual(await ids(), [initial[0]]);
  await page.fill("#query", rows[0].clipId);
  assert.ok((await ids()).includes(initial[0]));
  await page.click("#reset");
  if (initial.includes("20")) {
    await page.fill("#query", "２０ 分かち合う");
    assert.deepEqual(await ids(), ["20"]);
    assert.equal(await page.textContent("#count"), "1 本　／　2 組");
    await page.click("#reset");
  }
  if (!preview) {
    await page.selectOption("#group", "苦笑");
    assert.deepEqual(await ids(), ["47","48","49","50","51","52"]);
    await page.selectOption("#target", "viewers");
    assert.equal(await page.textContent("#count"), "6 本　／　6 組");
    await page.click('[data-id="52"]');
    await page.click("#nextClip");
    assert.equal(await page.textContent("#number"), "47");
    await page.click("#prevClip");
    assert.equal(await page.textContent("#number"), "52");
    await page.click('[data-rate="1"]');
    await page.locator("#track").focus();
    await page.keyboard.press("End");
    await pausedAt("52-f.mp4",339);
    await page.click("#advance");
    await page.waitForFunction(() => document.querySelector("#number").textContent === "47");
    await page.click("#advance");
    assert.ok(await video.evaluate(v => v.loop));
    await page.click("#reset");
  }
  await page.click('[data-id="' + initial[0] + '"]');
  await page.click('[data-view="p"]');
  await page.click('[data-rate="0.25"]');
  await page.click("#point");
  const firstPoint = Math.round(parseFloat(await page.textContent("#point"))*40);
  await pausedAt(initial[0] + "-p.mp4", firstPoint);
  assert.equal(await video.evaluate(v => v.playbackRate), .25);
  await page.keyboard.press("ArrowLeft");
  await pausedAt(initial[0] + "-p.mp4", firstPoint - 1);
  await page.keyboard.press("ArrowRight");
  await pausedAt(initial[0] + "-p.mp4", firstPoint);
  for (const [width,height] of [[1280,720],[1024,768],[390,844]]) {
    await page.setViewportSize({width,height});
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (width > 780) assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight));
    await page.screenshot({path:resolve(shots,width + ".png"),fullPage:true});
  }
  await page.selectOption("#mobile", initial.at(-1));
  assert.equal(await page.textContent("#number"), initial.at(-1));
  await page.goto("about:blank");
  await page.goto(url + "#" + initial.at(-1));
  assert.equal(await page.textContent("#number"), initial.at(-1));
  await page.waitForFunction(() => document.querySelector("video").currentTime > .04);
  await page.keyboard.press("Space");
  await page.waitForFunction(() => document.querySelector("video").paused);
  assert.deepEqual(errors, []);
  console.log("Filters, counts, controls and layouts OK");
} finally {
  await browser.close();
}
