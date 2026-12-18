import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const { PNG } = createRequire(new URL("../../apps/authoring-host/package.json", import.meta.url))("pngjs");
const hair = { x: 216, y: 1030, width: 138, height: 100 };

export function analyze(data, { width, height }) {
  if (data.length !== width * height * 4) throw new Error("Unexpected byte length");
  const counts = {
    sha256: createHash("sha256").update(data).digest("hex"),
    opaque: 0, partial: 0, transparent: 0, invalidPremultiplied: 0, hairPartial: 0
  };
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3];
    if (Math.max(data[i], data[i + 1], data[i + 2]) > alpha) ++counts.invalidPremultiplied;
    if (!alpha) ++counts.transparent;
    else if (alpha === 255) ++counts.opaque;
    else {
      ++counts.partial;
      const x = (i / 4) % width;
      const y = Math.floor(i / 4 / width);
      if (x >= hair.x && x < hair.x + hair.width && y >= hair.y && y < hair.y + hair.height) {
        ++counts.hairPartial;
      }
    }
  }
  return counts;
}

export function compare(a, b) {
  if (a.length !== b.length) throw new Error("Frame size mismatch");
  const diff = { pixels: 0, alphaPixels: 0, maxRGBA: [0, 0, 0, 0] };
  for (let i = 0; i < a.length; i += 4) {
    let changed = false;
    for (let c = 0; c < 4; ++c) {
      const delta = Math.abs(a[i + c] - b[i + c]);
      diff.maxRGBA[c] = Math.max(diff.maxRGBA[c], delta);
      if (delta) changed = true;
    }
    if (changed) ++diff.pixels;
    if (a[i + 3] !== b[i + 3]) ++diff.alphaPixels;
  }
  return diff;
}

export function composite(data, background) {
  const out = Buffer.alloc(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3];
    for (let c = 0; c < 3; ++c) {
      const rgb = data[i + c];
      if (background === "transparent") {
        out[i + c] = alpha ? Math.min(255, Math.round(rgb * 255 / alpha)) : 0;
      } else {
        out[i + c] = Math.min(255, rgb + (background === "white" ? 255 - alpha : 0));
      }
    }
    out[i + 3] = background === "transparent" ? alpha : 255;
  }
  return out;
}

export function saveImages(dir, label, raw, { width, height }) {
  for (const bg of ["black", "white", "transparent"]) {
    const data = composite(raw, bg);
    const file = join(dir, label + "-" + bg);
    writeFileSync(file + ".png", PNG.sync.write({ width, height, data }));
    if (bg === "transparent") continue;
    const crop = new PNG({ width: hair.width * 4, height: hair.height * 4 });
    for (let y = 0; y < crop.height; ++y) {
      for (let x = 0; x < crop.width; ++x) {
        const source = (hair.y + (y >> 2)) * width + hair.x + (x >> 2);
        data.copy(crop.data, (y * crop.width + x) * 4, source * 4, source * 4 + 4);
      }
    }
    writeFileSync(file + "-hair-4x.png", PNG.sync.write(crop));
  }
}
