import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const { PNG } = createRequire(new URL("../../../../apps/authoring-host/package.json", import.meta.url))("pngjs");
const name = process.argv[2];
assert.match(name, /^run-[a-zA-Z0-9]{6}$/);
const dir = join(import.meta.dirname, "local", name);
const poses = JSON.parse(readFileSync(join(dir, "poses.json")));
const width = 1080;
function components(image, test, y0, y1) {
  const mask = new Uint8Array(width * 1280);
  const pixels = image.data;
  for (let p = y0 * width; p < y1 * width; ++p) {
    if (pixels[4*p+3] > 240 && test(pixels[4*p], pixels[4*p+1], pixels[4*p+2])) mask[p] = 1;
  }
  const result = [];
  for (let p = y0 * width; p < y1 * width; ++p) {
    if (!mask[p]) continue;
    const queue = [p];
    mask[p] = 0;
    let x = 0, y = 0;
    for (let i = 0; i < queue.length; ++i) {
      const pos = queue[i];
      x += pos % width;
      y += Math.floor(pos / width);
      for (const next of [pos+1, pos-1, pos+width, pos-width]) {
        if (mask[next]) {
          mask[next] = 0;
          queue.push(next);
        }
      }
    }
    if (queue.length > 20) result.push([Math.round(x/queue.length), Math.round(y/queue.length), queue.length]);
  }
  return result.sort((a,b) => b[2] - a[2]);
}
const all = {};
for (const { label, pose } of poses) {
  assert.match(label, /^[a-z0-9-]+$/);
  const img = PNG.sync.read(readFileSync(join(dir, label + ".png")));
  assert.equal(img.width, width);
  assert.equal(img.height, 1280);
  const eyes = components(img, (r,g,b) => r > Math.max(g,b) + 45, 250, 630).slice(0,2).sort((a,b)=>a[0]-b[0]);
  const badge = components(img, (r,g,b) => Math.min(r,g,b) > 253, 50, 500)[0];
  const tie = components(img, (r,g,b) => r > Math.max(g,b) + 100, 760, 1190)[0];
  function dark(x, y, limit) {
    const p = 4*(y*width+x);
    return img.data[p+3] > 240 && Math.max(img.data[p],img.data[p+1],img.data[p+2]) < limit;
  }
  const irisX = (eyes[0][0] + eyes[1][0])/2;
  const roll = eyes[1][1] - eyes[0][1];
  // Locate the dark lapels next to the neck. The V at the end of the tie
  // anchors the search horizontally even when the Stage follows the input.
  const [left, right] = [-1,1].map(side => {
    for (let y=480; y<690; y++) {
      let count = 0;
      for (let dx=22; dx<=72; dx++) if (dark(tie[0]+Math.round(pose.parameterValues.param_body_angle_z*4)+side*dx, y, 40)) count++;
      if (count >= 5) return y;
    }
    throw Error("Missing shoulder " + label);
  });
  const shoulder = right-left;
  // Iris displacement relative to the dark upper lid, averaged across eyes.
  const gaze = eyes.reduce((sum, [x,y]) => {
    const xs = [];
    for (let i=-40; i<=40; i++) {
      for (let j=-40; j<=-8; j++) if (dark(x+i,y+j,80)) { xs.push(i); break; }
    }
    return sum - (xs[0]+xs.at(-1))/4;
  },0);
  const irisY = (eyes[0][1]+eyes[1][1])/2;
  const dx = eyes[1][0]-eyes[0][0];
  const badgeSide = ((badge[0]-irisX)*dx + (badge[1]-irisY)*roll)/Math.hypot(dx,roll);
  assert(eyes.every(eye => eye[2] > 160) && badge[2] > 950 && tie[2] > 150 && badgeSide > 50, label);
  all[label] = { eyes, badge, tie, irisX, roll, shoulder, gaze, badgeSide };
  console.log(label, irisX, roll, shoulder, gaze);
}
assert.equal(Object.keys(all).length, 26);
assert.deepEqual(all["front-on"], all["front-off"]);
for (const [mode, m] of [["on", 1], ["off", -1]]) {
  for (const [direction, sign] of [["plus", m], ["minus", -m]]) {
    const read = axis => all[axis + "-" + direction + "-" + mode];
    const front = all["front-on"];
    assert((read("yaw").irisX-front.irisX)*sign > 30);
    assert((read("yaw").tie[0]-front.tie[0])*sign > 12);
    assert((read("position").irisX-front.irisX)*sign > 90);
    assert((read("position").tie[0]-front.tie[0])*sign > 75);
    assert(read("roll").roll*sign < -40 && read("roll").shoulder*sign < -4);
    assert(read("gaze").gaze*sign > 5);
  }
  for (const [index, sign] of [[204, -m], [339, m]]) {
    const shot = all["2-" + index + "-" + mode];
    assert(shot.roll*sign > 45 && shot.shoulder*sign > 7);
  }
  assert(all["7-272-" + mode].gaze*m > 4 && all["7-998-" + mode].gaze*m < -4);
}
writeFileSync(join(dir, "metrics.json"), JSON.stringify(all, null, 2));
