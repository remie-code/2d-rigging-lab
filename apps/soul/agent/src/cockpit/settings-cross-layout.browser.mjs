// Run explicitly with Node and the editor workspace's Playwright Chromium.
// Every URL is intercepted. No server, profile or live settings are used.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = new URL("../../../../../", import.meta.url);
const { chromium, expect } = createRequire(new URL("apps/editor/package.json", root))("@playwright/test");
const output = new URL("tmp/cockpit-settings-wave-3g/", root);
await mkdir(output, { recursive: true });
const fixture = `<!doctype html><html lang="ja"><meta charset="utf-8"><div id="root"></div><script type="module">
import { h, render, useState } from "./vendor/htm.preact.standalone.mjs";
import { CockpitSettingsModal } from "./ui/settings-drawer.mjs";
import { injectStyles } from "./ui/styles.mjs";
import { createSettingsNotifications } from "./ui/settings/notifications.mjs";
injectStyles(document);
const notifications = createSettingsNotifications();
import { DrivePanel } from "./ui/control-bar.mjs";
import { Feed } from "./ui/feed.mjs";
import { feedAfterSseEvent, emptyFeed } from "./ui/rows.mjs";
const long = "星空観測会の配信準備".repeat(6) + "A".repeat(45);
const windows = ["星空の旅", long + "昼", long + "夜"].map(title => ({ title, processName: "Starlight" }));
const memory = { roleId:"mio", roleName:"ミオ", dir:"memories/mio/", lastRecordAtMs:Date.now()-3600000 };
const settings = {
  role: { id:"mio", displayName:"ミオ", roles:[{id:"mio",displayName:"ミオ"},{id:"rin",displayName:"リン"}],
    name:{display:"ミオ",canonical:"ミオ",latin:"Mio"},
    brain:"codex", voice:{ engine:"elevenlabs", elevenLabsVoiceId:"MioStudio", aivisSpeaker:42 }, speakStartMode:"classic" },
  brain:{brain:"codex",credentialHealth:true},
  memory, codexFast:{enabled:true}, compaction:{thresholdTokens:200000},
  selfFire:{enabled:true}, bargeIn:{enabled:true}, stream:{phase:"closed"},
  visionTarget:windows[0], visionHistory:{frameCount:4, intervalMs:2000},
  channel:{configured:true,url:"ws://127.0.0.1:17310/channel?token=••••"},
  chat:{source:"https://youtube.com/live/starlight",enteredThisBoot:false},
  streamPrep:{ directAudio:{stream:false,discord:true}, windowAudio:{stream:false,discord:false}, ocrEnabled:false },
  directAudioSupported:true
};
const fetchImpl = async path => {
  switch (path) {
    case "/api/windows": return Response.json({ windows });
    case "/api/discord/catalog": return Response.json({ guilds:[
      {id:"g",name:"星空観測会",channels:[{id:"c",name:"配信スタジオ"}]}] });
    case "/api/discord/prep": return Response.json({prep:{guildId:"g",channelId:"c",sttEngine:"whisper"}});
    case "/api/discord/vision-target": return Response.json({visionTarget:windows[0]});
    case "/api/chat/connect": return Response.json({}, {status:503});
    default: return Response.json({});
  }
};
const lines = ["今日は流星群を見に行こう。", "いいね。丘の上なら街の明かりも届かないよ。",
  "望遠鏡も持っていく？", "流れ星なら、空を広く見渡せるほうが見つけやすいよ。",
  "あ、今ひとつ流れた！", "見えた！　青く光って、長く尾を引いてたね。"];
const feed = lines.reduce((prev,text,i) => feedAfterSseEvent(prev,"transcript",{
  speaker:i%2?"soul":"you",text,latencyMs:i%2?460:undefined
}, Date.now()-(lines.length-i)*6000), emptyFeed());
function Harness() {
  const [state, set] = useState(settings);
  const applySnapshot = patch => set(old => ({...old,...patch}));
  window.setPhase = phase => applySnapshot({stream:{phase}});
  window.stress = () => applySnapshot({ memory:{...memory,dir:long.repeat(4)},chatDisplay:"retrying" });
  const driveSlot = h(DrivePanel,{...state, setSoul(){}, fireNote:"", setFireNote(){}, applySnapshot, fetchImpl, notifications});
  const logSlot = (active,onReturnFromDetails) => h(Feed,{active,onReturnFromDetails,notifications,
    rows:feed.rows, discarded:0, uptimeText:"00:18:20"});
  return h(CockpitSettingsModal,{open:true, settings:state, chatDisplay:state.chatDisplay,
    discordAvailable:true, driveSlot, logSlot, applySnapshot, fetchImpl, notifications});
}
render(h(Harness), document.querySelector("#root"));
</script>`;

async function verify(browser, width, height) {
  const page = await browser.newPage({ viewport: { width, height }, serviceWorkers: "block" });
  const errors = [];
  page.on("pageerror", error => { errors.push(error.message); console.error(error); });
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === "http://cockpit.invalid") {
      if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: fixture });
      if (/^\/(ui|vendor|view-logic)\/[\w./-]+\.mjs$/.test(url.pathname)) {
        return readFile(new URL("." + url.pathname, import.meta.url))
          .then(body => route.fulfill({ contentType: "text/javascript", body }));
      }
    }
    console.error(url.href); errors.push(url.href);
    return route.abort();
  });
  page.setDefaultTimeout(4000);
  await page.goto("http://cockpit.invalid/");
  const find = selector => page.locator(selector);
  const shot = name => page.screenshot({ path: fileURLToPath(new URL(width + "-" + name + ".png", output)) });
  const press = key => page.keyboard.press(key);
  const tabs = find("[role=tab]");
  const panel = find("[role=tabpanel]:visible");
  const bounds = () => find("[role=dialog], .cockpit-settings-head, [role=tab], .settings-notices").evaluateAll(nodes =>
    nodes.map(node => node.getBoundingClientRect().toJSON()));
  const select = find("#vision-target-select");
  await expect(select.locator("option")).toHaveCount(3);
  await page.evaluate(() => document.fonts.ready);
  const initial = await bounds();
  assert.equal(initial.length, 9);
  for (const box of initial) assert.ok(box.x >= 0 && box.y >= 0 && box.right <= width && box.bottom <= height);
  async function stable(name) {
    await expect(panel).toHaveAttribute("id", "cockpit-settings-panel-" + name);
    assert.deepEqual(await bounds(), initial);
    assert.deepEqual(await find("html, body, [role=dialog], [role=tabpanel]:visible, .feed-scroll:visible").evaluateAll(nodes =>
      nodes.filter(el => el.scrollWidth > el.clientWidth ||
        (!el.matches("[role=tabpanel], .feed-scroll") && el.scrollHeight > el.clientHeight))
        .map(el => el.id || el.tagName)), [], name);
  }
  const names = ["prepare","discord","role","drive","memory","log"];
  for (const name of names) {
    await find("#cockpit-settings-tab-" + name).click();
    if (name === "discord") {
      await find(".btn-discord-catalog").click();
      await expect(find("#discord-guild-select option:checked")).toHaveText("星空観測会");
      await panel.evaluate(el => el.scrollTop = 0);
    }
    if (name === "drive") await page.evaluate(() => window.setPhase("open"));
    await stable(name);
    const overflow = await panel.evaluate(el => el.scrollHeight-el.clientHeight);
    if (width === 1280) assert.equal(overflow, 0, name);
    console.log(width, name, "panel overflow", overflow);
    await shot(name);
  }
  await page.mouse.move(0,0);
  await tabs.last().focus();
  await press("Home");
  await page.evaluate(() => window.setPhase("closed"));
  const position = () => panel.evaluate(el => [el.scrollTop,...Array.from(el.querySelectorAll("#chat-source,.btn-chat-connect,.btn-vision-target-set"),
    node => node.getBoundingClientRect().toJSON())]);
  const idle = await position();
  await page.evaluate(() => window.stress());
  await expect(panel).toContainText("再試行中");
  assert.deepEqual(await position(), idle);
  for (const [index,name] of names.entries()) {
    if (index) await press("ArrowRight");
    await expect(tabs.nth(index)).toBeFocused();
    await stable(name);
    if (name === "memory") await expect(panel).toContainText("星空観測会の配信準備");
  }
  await press("Home");
  const apply = find(".btn-vision-target-set");
  await select.focus();
  const before = await apply.boundingBox();
  await press("Space");
  await expect(find("#vision-target-select:open")).toHaveCount(1);
  for (const end of ["昼","夜"]) {
    const option = select.locator("option").filter({hasText:end});
    await option.scrollIntoViewIfNeeded();
    await expect(option).toBeInViewport({ratio:1});
    await expect(option).toContainText("星空観測会の配信準備".repeat(6) + "A".repeat(45) + end);
    assert.ok(await option.evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.left >= 0 && r.right <= innerWidth && el.scrollWidth <= el.clientWidth &&
        el.scrollHeight <= el.clientHeight && r.height > 35;
    }));
  }
  await press("End");
  await press("Enter");
  await expect(select).toHaveValue(/夜$/);
  assert.deepEqual(await apply.boundingBox(), before);
  await expect(find(".settings-select-preview:popover-open")).toHaveAttribute("data-label", /夜/);
  await press("Tab");
  const chat = find("#chat-source");
  const url = "https://youtube.com/live/" + "x".repeat(420);
  await chat.fill(url);
  const connect = find(".btn-chat-connect");
  await connect.focus();
  const anchor = await position();
  await press("Enter");
  await expect(find(".settings-notice")).toBeInViewport({ratio:1});
  await expect(connect).toBeFocused();
  assert.deepEqual(await position(), anchor);
  await stable("prepare");
  await shot("failure");
  await page.getByText("詳細を見る",{exact:true}).click();
  const selected = find(".feed-failure[aria-current=true]");
  await expect(selected).toBeInViewport();
  await expect(selected).toContainText("HTTP 503");
  assert.notEqual(await selected.evaluate(el => getComputedStyle(el).boxShadow), "none");
  await stable("log");
  await shot("highlight");
  await press("Escape");
  await stable("prepare");
  await expect(chat).toHaveValue(url);
  await expect(connect).toBeFocused();
  assert.deepEqual(await position(), anchor);
  assert.deepEqual(errors, []);
  await page.close();
}

// Windows Chromium may also write debug.log relative to its inherited cwd.
process.chdir(fileURLToPath(output));
const logPath = fileURLToPath(new URL("chromium.log", output));
const browser = await chromium.launch({
  args: ["--log-file=" + logPath],
  env: { ...process.env, CHROME_LOG_FILE: logPath }
});
try {
  await verify(browser, 1280, 800);
  await verify(browser, 360, 640);
  await verify(browser, 320, 480);
} finally {
  await browser.close();
}
