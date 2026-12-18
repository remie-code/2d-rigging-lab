import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { verifyFrame } from "../../../player-2d-spout/product-check.mjs";
import { analyze, composite } from "../../../player-2d-spout/pixels.mjs";
import { captures } from "./cases.mjs";

const { PNG } = createRequire(new URL("../../../../apps/authoring-host/package.json", import.meta.url))("pngjs");

// Match two patches centered on the tilted irises in rev 2242. Search independently
// so zoom, rotation or a pan drift at 2/3 resolution cannot cancel one another.
export function registerEyes(wide, reduced) {
  return [[1244, 859], [1352, 926]].map(([x, y]) => {
    let best = { error: Infinity };
    for (let dy = -5; dy <= 5; dy++) {
      for (let dx = -5; dx <= 5; dx++) {
        let sum = 0, count = 0;
        for (let j = Math.round(y * 2 / 3) - 20; j < y * 2 / 3 + 20; j++) {
          for (let i = Math.round(x * 2 / 3) - 20; i < x * 2 / 3 + 20; i++) {
            const a = (Math.floor((j + 0.5) * 1.5) * 1620 + Math.floor((i + 0.5) * 1.5)) * 4;
            const b = ((j + dy) * 1080 + i + dx) * 4;
            for (let c = 0; c < 3; c++) sum += Math.abs(wide[a + c] - reduced[b + c]);
            count += 3;
          }
        }
        if (sum / count < best.error) best = { x, y, dx, dy, error: sum / count };
      }
    }
    assert(best.error < 12 && best.dx === 0 && best.dy === 0, JSON.stringify(best));
    return best;
  });
}

// Compare the entire overlapping image. Permit subpixel rasterization differences
// but require all four channels outside the frame to be exactly zero.
export function compareCenter(source, target, checkBars) {
  const left = (target.width - source.width) / 2;
  const top = (target.height - source.height) / 2;
  let sum = 0, pixels = 0, outside = 0, leaked = 0;
  for (let y = 0; y < target.height; y++) {
    for (let x = 0; x < target.width; x++) {
      const t = (y * target.width + x) * 4;
      if (x < left || y < top || x >= left + source.width || y >= top + source.height) {
        outside++;
        if (target.data.readUInt32LE(t)) leaked++;
        continue;
      }
      const s = ((y - top) * source.width + x - left) * 4;
      for (let c = 0; c < 4; c++) sum += Math.abs(source.data[s + c] - target.data[t + c]);
      pixels++;
    }
  }
  const mean = sum / (pixels * 4);
  assert(mean < 0.1, "Overlap mean absolute error " + mean);
  if (checkBars) assert(outside > 0 && !leaked, "Nonzero band pixels " + leaked);
  return { mean, pixels, outside, nonzeroOutside: leaked };
}

function headEdge({ width, data }) {
  let right = 0, atEdge = 0;
  // Both chins end above y=1020. Exclude the long hair below the chin.
  for (let y = 400; y < 1020; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] === 0) continue;
      right = Math.max(right, x);
      if (x === width - 1) atEdge++;
    }
  }
  return { right, atEdge, margin: width - 1 - right };
}

// Count the red iris itself on both sides of the old right edge, independently
// of the silhouette (long hair also runs into the old edge below the face).
function iris(data) {
  let inside = 0, recovered = 0;
  for (let y = 900; y < 956; y++) {
    for (let x = 1328; x < 1380; x++) {
      const i = (y * 1620 + x) * 4;
      if (data[i] > Math.max(data[i + 1], data[i + 2]) + 45) {
        if (x < 1350) inside++;
        else recovered++;
      }
    }
  }
  assert(inside > 50 && recovered > 50, "Expected a partially clipped iris");
  return { inside, recovered };
}

function compareResolution(wide, reduced) {
  let sum = 0;
  for (let y = 0; y < 1280; y++) {
    for (let x = 0; x < 1080; x++) {
      const a = (Math.floor((y + 0.5) * 1.5) * 1620 + Math.floor((x + 0.5) * 1.5)) * 4;
      const b = (y * 1080 + x) * 4;
      for (let c = 0; c < 4; c++) sum += Math.abs(wide[a + c] - reduced[b + c]);
    }
  }
  const mean = sum / reduced.length;
  assert(mean < 2, "Full-frame mean absolute error " + mean);
  return mean;
}

export function check(dir) {
  const images = {};
  const report = { alpha: {}, received: {}, head: {}, overlap: {} };
  const read = label => readFileSync(join(dir, label + ".rgba"));
  for (const [label, entry] of Object.entries(captures)) {
    const { width, height } = entry;
    const data = read(label);
    images[label] = { width, height, data };
    const alpha = analyze(data, entry);
    const { hairPartial, ...counts } = alpha; // Phase 2 hair coordinates are not valid for this pose.
    report.alpha[label] = counts;
    assert(alpha.transparent && alpha.opaque && alpha.partial && !alpha.invalidPremultiplied);
    for (const bg of entry.send ? ["transparent", "black", "white"] : ["transparent"]) {
      const path = join(dir, label + "-" + bg + ".png");
      writeFileSync(path, PNG.sync.write({ width, height, data: composite(data, bg) }));
    }
  }
  for (const key of ["neutral", "old", "wide"]) report.head[key] = headEdge(images[key]);
  assert(report.head.neutral.margin > 0 && report.head.old.atEdge > 50 && report.head.wide.margin > 0,
    JSON.stringify(report.head));
  report.overlap.wide = compareCenter(images.old, images.wide, false);
  report.overlap.browserOld = compareCenter(images.old, images.browserOld, true);
  for (const key of ["preview", "browserWide", "browserTall"]) {
    report.overlap[key] = compareCenter(images.reduced, images[key], true);
  }
  report.eyes = registerEyes(images.wide.data, images.reduced.data);
  report.iris = iris(images.wide.data);
  report.resolutionMean = compareResolution(images.wide.data, images.reduced.data);
  for (const key of ["old", "wide", "reduced"]) {
    report.received[key] = verifyFrame(images[key].data, read(key + "-received"));
  }
  writeFileSync(join(dir, "report.json"), JSON.stringify(report, null, 2));
  console.log(report.head, report.overlap, report.eyes, "Verified", Object.keys(report.received));
}
