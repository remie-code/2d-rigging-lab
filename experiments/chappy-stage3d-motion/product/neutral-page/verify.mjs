// Use the local Playwright package and an H.264-capable Chrome.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const { chromium } = createRequire(new URL("../../../../apps/editor/package.json", import.meta.url))("@playwright/test");
const work = resolve(process.argv[2] ?? "tmp/chappy-w4-d");
const shots = resolve(work, "encode", "screens");
await mkdir(shots, { recursive: true });
const preview = process.argv.includes("--preview");
const browser = await chromium.launch({ channel: "chrome", args: ["--disable-gpu"] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(10000);
  await page.goto(pathToFileURL(resolve(work, "review/index.html")).href);
  const video = page.locator("video");
  await video.evaluate(v => {
    v.addEventListener("loadstart", () => { delete v.dataset.rendered; });
    function callback(_, data) {
      v.dataset.rendered = Math.round(data.mediaTime * 30);
      v.requestVideoFrameCallback(callback);
    }
    v.requestVideoFrameCallback(callback);
  });
  async function pausedAt(frame, name) {
    await page.waitForFunction(([f, name]) => {
      const v = document.querySelector("video");
      return v.currentSrc.endsWith("/" + name + ".mp4") && v.paused && v.readyState >= 2 && !v.seeking
        && +v.dataset.rendered === f && +document.querySelector("#track").value === f;
    }, [frame, name]);
  }
  async function snap(name) {
    await page.screenshot({ path: resolve(shots, name + ".png"), fullPage: true });
  }
  const tabs = await page.locator("nav button").evaluateAll(list => list.map(b => b.dataset.scene));
  if (!preview) assert.deepEqual(tabs, ["game-0", "game-1", "game-2", "continuous"]);
  assert.ok(tabs.length > 0);
  await page.waitForFunction(() => document.querySelector("video").currentTime > .04);
  await page.click('[data-rate="0.5"]');
  for (const id of tabs) {
    await page.click('[data-scene="' + id + '"]');
    await page.waitForFunction(id => {
      const v = document.querySelector("video");
      return v.currentSrc.includes("/" + id) && !v.paused && v.currentTime > .04;
    }, id);
    const views = await page.locator("[data-view]:visible").evaluateAll(list => list.map(b => b.dataset.view));
    if (id === "continuous") {
      assert.deepEqual(views, []);
      assert.equal(await video.evaluate(v => v.duration), 180);
      assert.equal(await page.locator("#points button").count(), 5);
      const inputs = JSON.parse(await readFile(resolve(work, "inputs/continuous.json"), "utf8"));
      const changes = await page.locator("#events button").evaluateAll(list => list.map(b => +b.dataset.frame));
      assert.equal(changes.length, 21);
      let gestures = 0;
      for (const frame of changes) {
        await page.click('#events [data-frame="' + frame + '"]');
        await pausedAt(frame, id);
        assert.equal(await page.locator("#events [aria-current]").getAttribute("data-frame"), String(frame));
        assert.equal((await page.textContent("#gesture")) !== "なし", !!inputs[frame].neutral?.gestureId);
        if (inputs[frame].neutral?.gestureId) gestures++;
      }
      assert.equal(gestures, 9);
      for (const f of [0, 1080, 2160, 3240, 4320]) {
        await page.click('#points [data-frame="' + f + '"]');
        await pausedAt(f, id);
        // Inspect a settled pose and the first gesture in this context, not just the transition.
        const gesture = changes.find(i => i > f && i < f + 1080 && inputs[i].neutral?.gestureId);
        for (const frame of [f + 150, gesture + 24]) {
          await page.locator("#track").evaluate((input, n) => {
            input.value = n;
            input.dispatchEvent(new Event("input"));
          }, frame);
          await pausedAt(frame, id);
          await snap(id + "-" + frame);
        }
      }
      await page.locator("#track").focus();
      await page.keyboard.press("End");
      await pausedAt(5399, id);
      await page.keyboard.press("Home");
      await pausedAt(0, id);
      console.log("continuous: 5400 frames,", changes.length, "changes, timeline OK");
      continue;
    }
    if (!preview) assert.deepEqual(views, ["p", "s", "2d"]);
    const jump = id === "game-0" ? page.locator('#points [data-frame="339"]') : page.locator("#points button").nth(1);
    const cue = +await jump.getAttribute("data-frame");
    await jump.click();
    await page.click("#marker");
    for (const view of views) {
      const file = id + "-" + view;
      await page.click('[data-view="' + view + '"]');
      await pausedAt(cue, file);
      const state = await video.evaluate(v => [v.muted, v.loop, v.playbackRate, v.duration]);
      assert.deepEqual(state, [true, true, .5, 25]);
      assert.ok(await page.isVisible("#mark"));
      await snap(file);
      await page.click("#game");
      assert.equal(await page.isVisible("#mark"), false);
      assert.ok(await video.evaluate(v => v.getBoundingClientRect().left < v.parentElement.getBoundingClientRect().left));
      await pausedAt(cue, file);
      await snap(file + "-pair");
      if (id === "game-0") {
        if (view !== "2d") {
          await page.click('#points [data-frame="180"]');
          await pausedAt(180, file);
          await snap(file + "-6s");
        }
        await page.click('#points [data-frame="360"]');
        await pausedAt(360, file);
        await snap(file + "-12s");
        await jump.click();
        await pausedAt(cue, file);
      }
      await page.click("#game");
      await page.click("#next");
      await pausedAt(cue + 1, file);
      await page.click("#back");
      await pausedAt(cue, file);
      console.log(file, "OK at", cue);
    }
    await page.click("#marker");
  }
  await page.click('[data-scene="' + tabs[0] + '"]');
  await page.click('[data-rate="0.25"]');
  await page.waitForFunction(() => document.querySelector("video").currentTime > .10);
  await page.keyboard.press("Space");
  assert.ok(await video.evaluate(v => v.paused && v.playbackRate === .25));
  await page.click('[data-rate="1"]');
  for (const [width, height] of [[1280, 720], [1024, 768], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const id of new Set([tabs[0], tabs.at(-1)])) {
      await page.click('[data-scene="' + id + '"]');
      const jump = page.locator(id === "continuous" ? "#events button" : "#points button").nth(1);
      await jump.click();
      const file = (await page.locator("#direct").getAttribute("href")).replace(".mp4", "");
      await pausedAt(+await jump.getAttribute("data-frame"), file);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (width > 780) assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight));
      await snap(id + "-" + width);
    }
  }
  assert.deepEqual(errors, []);
  console.log("Frame stepping, seek, replay toggle, playback, responsive layout OK");
} finally {
  await browser.close();
}
