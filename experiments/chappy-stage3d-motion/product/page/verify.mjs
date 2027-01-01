// Use the repository's Playwright dependency and a browser with an H.264 decoder.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const { chromium } = createRequire(new URL("../../../../apps/editor/package.json", import.meta.url))("@playwright/test");
const root = resolve(process.argv[2] ?? "tmp/chappy-w3-d");
const shots = resolve(root, "encode", "screens");
await mkdir(shots, { recursive: true });
const scenarios = {
  "think-e3": [360, 108], "turn-think": [360, 108], "lean-startle": [360, 108],
  wry: [219, 28], "rise-e3": [330, 66], "release-e3": [420, 181], third: [360, 150],
};
const browser = await chromium.launch({ channel: "chrome", args: ["--disable-gpu"] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("requestfailed", r => {
    if (!r.failure().errorText.includes("ABORTED")) errors.push(r.url());
  });
  await page.goto(pathToFileURL(resolve(root, "review", "index.html")).href);
  const video = page.locator("video");
  const buttons = await page.locator("nav button").evaluateAll(list => list.map(b => b.dataset.scene));
  if (!process.argv.includes("--preview")) assert.deepEqual(buttons, Object.keys(scenarios));
  assert.equal(buttons[0], "think-e3");

  // Check the decoded picture, not just the displayed time or range input.
  await video.evaluate(v => {
    v.addEventListener("loadstart", () => { delete v.dataset.rendered; });
    function frameCallback(now, data) {
      v.dataset.rendered = Math.round(data.mediaTime * 30);
      v.requestVideoFrameCallback(frameCallback);
    }
    v.requestVideoFrameCallback(frameCallback);
  });
  async function pausedAt(f, file) {
    await page.waitForFunction(([f, file]) => {
      const v = document.querySelector("video");
      return v.readyState >= 2 && v.paused && !v.seeking && v.currentSrc.endsWith("/" + file)
        && +v.dataset.rendered === f && +document.querySelector("#track").value === f;
    }, [f, file]);
  }

  for (const [i, scene] of buttons.entries()) {
    const [count, cue] = scenarios[scene];
    if (i) await page.click('[data-scene="' + scene + '"]');
    await page.waitForFunction(scene => {
      const v = document.querySelector("video");
      return v.currentSrc.includes("/" + scene + "-") && !v.paused && v.currentTime > 0.04;
    }, scene);
    assert.equal(await page.locator("#track").getAttribute("max"), String(count - 1));
    await page.click('[data-rate="0.5"]');
    await page.locator("#points button").filter({ hasText: (cue / 30).toFixed(2) }).click();
    for (const view of ["p", "s", "f"]) {
      const file = scene + "-" + view + ".mp4";
      if (view !== "p" || i) await page.click('[data-view="' + view + '"]');
      await pausedAt(cue, file);
      assert.equal(await page.locator("#direct").getAttribute("href"), file);
      const [rate, duration, muted, loop] = await video.evaluate(v => [v.playbackRate, v.duration, v.muted, v.loop]);
      assert.deepEqual([rate, muted, loop], [0.5, true, true]);
      assert.ok(Math.abs(duration * 30 - count) < 0.01);
      await page.screenshot({ path: resolve(shots, file + ".png") });
      await page.click("#next");
      await pausedAt(cue + 1, file);
      await page.click("#back");
      await pausedAt(cue, file);
    }
    console.log(scene, "3 views, frame", cue, "OK");
  }

  const last = buttons.at(-1), file = last + "-f.mp4";
  await page.locator("#track").focus();
  await page.keyboard.press("End");
  await pausedAt(scenarios[last][0] - 1, file);
  await page.keyboard.press("Home");
  await pausedAt(0, file);
  await page.keyboard.press("ArrowRight");
  await pausedAt(1, file);
  await page.click('[data-rate="0.25"]');
  await page.click("#play");
  await page.waitForFunction(() => document.querySelector("video").currentTime > 0.1);
  await page.click("#play");
  assert.ok(await video.evaluate(v => v.paused && v.playbackRate === 0.25));
  await page.click('[data-rate="1"]');
  await page.click('[data-scene="think-e3"]');
  await page.click('[data-view="p"]');
  await page.locator("#points button").nth(1).click();
  await pausedAt(122, "think-e3-p.mp4");
  await page.keyboard.press("Space");
  await page.waitForFunction(() => document.querySelector("video").currentTime > 4.15);
  const before = await video.evaluate(v => v.currentTime);
  await page.click('[data-view="s"]');
  await page.waitForFunction(() => {
    const v = document.querySelector("video");
    return v.currentSrc.endsWith("/think-e3-s.mp4") && !v.paused && !v.seeking && v.readyState >= 2;
  });
  const after = await video.evaluate(v => v.currentTime);
  assert.ok(after >= before - 1 / 30 && after < before + 1);
  await page.click('[data-view="p"]');
  await page.locator("#points button").nth(1).click();
  await pausedAt(122, "think-e3-p.mp4");
  for (const [width, height] of [[1280, 720], [1024, 768], [390, 844]]) {
    await page.setViewportSize({ width, height });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (width > 780) assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight));
    await page.screenshot({ path: resolve(shots, width + ".png"), fullPage: true });
  }
  assert.deepEqual(errors, []);
  console.log("Frame seek, playback controls, viewports OK");
} finally {
  await browser.close();
}
