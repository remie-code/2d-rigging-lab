import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { analyzeFrame, decodePng, digest } from "../receiver/check.mjs";
import { browserPixels, imageDifference } from "../w3/evidence.mjs";

export const size = { width: 1080, height: 1920 };
export const local = join(import.meta.dirname, "local");

export function checkDirectory(directory) {
  assert.equal(dirname(directory), local);
  assert.match(basename(directory), /^run-[a-zA-Z0-9_-]+$/);
  assert.equal(realpathSync(directory), directory);
}

export function read(directory, file) {
  assert.match(file, /^[0-9a-zA-Z_-]+\.(?:rgba|jsonl|png|csv)$/);
  const path = join(directory, file);
  assert.equal(realpathSync(path), path);
  return readFileSync(path);
}

export const rows = (directory, file) =>
  read(directory, file).toString("utf8").trim().split("\n").map(line => JSON.parse(line));

// W3's untracked, static model and camera. Pin the references independently
// from W4 so swapping every capture or flipping them together cannot pass.
export function references() {
  const dir = resolve(import.meta.dirname, "../receiver/local/run-GROpMI");
  const twoD = read(dir, "shot-before.rgba");
  const unity = read(dir, "shot-unity.rgba");
  assert.equal(digest(twoD), "93b527f5b55a538c9d60061c5eac12b82de6ae1d767097c050c2a1caf254d136");
  assert.equal(digest(unity), "60366ede4af5d6a4d9361479f46276c29dbe90efe6fb46169e0d2fba9951b199");
  return { twoD, unity };
}

export function sample(data, { width, height } = size) {
  assert.equal(data.length, width * height * 4);
  const grid = Buffer.alloc(16 * 24 * 4);
  for (let y = 0; y < 24; y++) {
    for (let x = 0; x < 16; x++) {
      const index = (Math.floor((2 * y + 1) * height / 48) * width + Math.floor((2 * x + 1) * width / 32)) * 4;
      data.copy(grid, (y * 16 + x) * 4, index, index + 4);
    }
  }
  return grid;
}

// Left lock of light hair against transparency in the two W3 portrait views.
// All bounds are half-open, with y measured down from the top of the image.
export function portrait(data, kind, reference) {
  assert(["twoD", "unity"].includes(kind));
  const stats = analyzeFrame(data, size, reference);
  const [left, top, right, bottom] = kind === "twoD" ? [340, 392, 385, 485] : [120, 790, 192, 946];
  let partial = 0, aboveAlpha = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const i = (y * size.width + x) * 4;
      const alpha = data[i + 3];
      if (alpha === 0 || alpha === 255) continue;
      partial++;
      if (Math.max(data[i], data[i + 1], data[i + 2]) > alpha) aboveAlpha++;
    }
  }
  assert(partial && aboveAlpha, "Missing straight-alpha hair edge");
  return { ...stats, hair: { partial, aboveAlpha } };
}

export function checkBrowser(log, name, load, refs, dimensions = size) {
  assert.deepEqual(log.map(row => row.label), ["before", "unity", "new", "reload", "reconnect", "returned"]);
  const differences = {};
  let last = 0;
  for (const row of log) {
    const { label, ws, pixels, utcMs } = row;
    assert.equal(row.name, name);
    assert(Number.isSafeInteger(utcMs) && utcMs > last);
    last = utcMs;
    assert.deepEqual([row.sameAddress, row.navigations, row.errors, ws.invalid], [true, 1, 0, 0]);
    const empty = label !== "before" && label !== "returned";
    const png = load("browser-" + label + ".png");
    assert.deepEqual(browserPixels(png, dimensions, empty), pixels);
    if (["new", "reload", "reconnect"].includes(label)) {
      const opens = label === "reconnect" ? 2 : 1;
      assert.deepEqual([ws.opened, ws.emptyResync, ws.closed, ws.loaded], [opens, opens, opens - 1, 0]);
      assert(ws.empty >= opens);
    } else {
      assert.deepEqual([ws.opened, ws.closed], [1, 0]);
      assert(ws.loaded >= 1);
      if (label !== "before") assert(ws.empty > 0);
      if (label === "unity") assert.equal(ws.loaded, log[0].ws.loaded);
      if (label === "returned") assert(ws.loaded > log[0].ws.loaded);
    }
    if (!empty) {
      const data = decodePng(png, dimensions);
      const twoD = imageDifference(data, refs.twoD);
      const unity = imageDifference(data, refs.unity);
      assert(twoD < 0.05 && twoD < unity, "Wrong Browser portrait");
      differences[label] = { twoD, unity };
    }
  }
  assert.equal(log[0].pixels.sha256, log.at(-1).pixels.sha256);
  return { differences, transparent: log[1].pixels.transparent };
}
