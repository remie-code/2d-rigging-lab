import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";

// [x, y, width, height] in the original PNG, origin at the upper left.
// body is the background layer. The main window's former mirror switch is excluded.
function main(left, partner) {
  const end = partner ? 504 : 657;
  return {
    image: "main", partner, size: [440, partner ? 256 : 332],
    crop: [left, 108, 859, end + (partner ? 94 : 90) - 108],
    rects: {
      title: [left, 108, 859, 79], body: [left, 187, 859, end - 187],
      identity: [left, 187, 859, 211], status: [left, 398, 859, 106],
      ...partner ? {} : { action: [77, 533, 457, 94] },
      footer: [left, end, 859, partner ? 94 : 90],
      stage: [left + 532, end + 27, 298, 34]
    },
    points: {
      title: [left + 515, 140], body: [left + 510, 330], footer: [left + 481, end + 30],
      ...partner ? {} : { action: [103, 562] }
    }
  };
}

function settings(image, y, action, label, accent) {
  const partner = image === "partner";
  return {
    image, partner, size: [1000, 656], crop: [19, 20, 1498, 979], label,
    rects: {
      title: [19, 20, 1498, 62], nav: [19, 82, 405, 917],
      body: [424, 82, 1093, 917], selected: [32, y - 34, 380, 68],
      heading: [470, 132, partner || image === "motion" ? 240 :
        image === "diagnostics" ? 98 : image === "outputs" ? 198 : 288, 45],
      stage: [57, 918, 340, 35], action
    },
    points: {
      title: [800, 48], body: [954, 115], nav: [215, 842], selected: [363, y],
      ...accent ? { action: accent } : {}
    }
  };
}

export const windows = {
  host: main(48, false), cohost: main(934, true),
  characters: settings("characters", 368, [1186, 131, 302, 52], "人物追加", [1199, 155]),
  tracking: settings("tracking", 450, [1412, 758, 74, 39], "左右反転", [1432, 780]),
  motion: settings("motion", 528, [713, 297, 617, 49], "部位選択"),
  framing: settings("framing", 607, [1264, 767, 222, 57], "枠適用", [1280, 798]),
  outputs: settings("outputs", 684, [1412, 294, 74, 39], "Spout2切替", [1431, 311]),
  diagnostics: settings("diagnostics", 762, [1171, 222, 314, 57], "計測", [1195, 244]),
  partner: settings("partner", 450, [839, 298, 647, 51], "仕草選択")
};

export function relative([x, y, w, h], [left, top, width, height]) {
  return [(x - left) / width, (y - top) / height, w / width, h / height];
}

// Decode in a separate blank page, never in the renderer under test.
export async function sample(page, png, points) {
  return page.evaluate(async ({ data, points }) => {
    const img = new Image();
    img.src = "data:image/png;base64," + data;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const colors = {};
    for (const [name, [x, y]] of Object.entries(points)) {
      if (x < 4 || y < 4 || x + 4 >= img.width || y + 4 >= img.height) {
        throw new Error("invalid sample " + name);
      }
      const pixels = ctx.getImageData(x - 4, y - 4, 9, 9).data;
      colors[name] = "#" + [0, 1, 2].map(c => pixels.filter((_, i) => i % 4 === c)
        .sort()[40].toString(16).padStart(2, "0")).join("");
    }
    return { colors, pixels: [img.width, img.height] };
  }, { data: png.toString("base64"), points });
}

export async function reference(page, spec) {
  const file = new URL(`../../../discussion/runtime-player/screens/player-stage-phase5/${spec.image}.png`, import.meta.url);
  const png = await readFile(file);
  const metrics = await sample(page, png, spec.points);
  const expected = spec.image === "main" ? [1840, 854] : [1536, 1024];
  if (String(metrics.pixels) !== String(expected)) throw new Error("mock size changed");
  return { ...spec, ...metrics, sha256: createHash("sha256").update(png).digest("hex") };
}
