const { app, BrowserWindow, dialog, nativeImage } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual: same } = require("node:util");

let phase = "isolation";
const check = condition => { if (!condition) throw Error("Check failed"); };

async function probe() {
  const dir = process.cwd();
  const root = path.resolve(__dirname, "../../../apps/runtime-player/local/Phase5/saved");
  check(path.dirname(dir) === root && /^image-[a-zA-Z0-9]{6}$/.test(path.basename(dir)) &&
    fs.realpathSync.native(dir) === dir && app.getPath("userData") === path.join(dir, "profile") &&
    ["APPDATA", "LOCALAPPDATA", "TEMP", "TMP"].every(key => process.env[key] === dir));
  app.disableHardwareAcceleration();
  await app.whenReady();
  phase = "imports";
  const { playerApis } = await import("./player.mjs");
  const api = await playerApis(true);
  phase = "png";
  const png = path.join(dir, "stage.png"), bad = path.join(dir, "invalid.png");
  const width = 480, height = 240;
  const pixels = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) pixels.fill(255, y * width * 4, (y * width + width / 2) * 4);
  const source = nativeImage.createFromBitmap(pixels, { width, height });
  fs.writeFileSync(png, source.toPNG(), { flag: "wx" });
  fs.writeFileSync(bad, "Invalid", { flag: "wx" });
  phase = "save";
  const data = path.join(dir, "data");
  const registry = api.createCharacterRegistry(data);
  const characterId = await registry.edit({ action: "addCharacter", name: "Test" });
  // No real picker or window. Decode, resize, PNG encode and registry writes use production code.
  let picked = png;
  dialog.showOpenDialog = async () => ({ canceled: !picked, filePaths: picked ? [picked] : [] });
  const edit = (action, expectedRevision) => api.handleCharacterEdit({ action, expectedRevision, characterId },
    () => null, registry, request => registry.edit(request));
  check((await edit("chooseThumbnail", 1)).result === "saved");
  const read = () => api.createCharacterRegistry(data).read();
  const saved = await read();
  const image = nativeImage.createFromDataURL(saved.characters[0].thumbnail);
  check(same(image.getSize(), { width: 192, height: 96 }));
  check(image.toBitmap()[3] === 255 && image.toBitmap().at(-1) === 0);
  phase = "retain";
  picked = bad;
  check((await edit("chooseThumbnail", 2)).result === "error" && same(saved, await read()));
  picked = null;
  check((await edit("chooseThumbnail", 2)).result === "canceled" && same(saved, await read()));
  phase = "clear";
  check((await edit("clearThumbnail", 2)).result === "saved");
  const cleared = await read();
  check(!("thumbnail" in cleared.characters[0]) && cleared.revision === 3 && BrowserWindow.getAllWindows().length === 0);
  fs.writeFileSync(path.join(dir, "passed"), "6", { flag: "wx" });
}

probe().then(() => app.exit(0), () => { console.error("Image check failed at " + phase); app.exit(1); });
