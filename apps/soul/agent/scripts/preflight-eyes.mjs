// Exercise the window list, exact-title resolution and one-shot WGC together.
// Keep the list and all pixels in memory. Only capture the window created here.
import assert from "node:assert/strict";
import { listWindows } from "../src/eyes/window-list.mjs";
import { fixture } from "./wgc/fixture.mjs";

const f = await fixture({ listed: true });
try {
  const { pid, title, key } = f.initial;
  const result = await listWindows();
  assert.equal(result.error, undefined);
  assert.ok(result.windows.some(window => window.pid === pid && window.title === title));
  const image = await f.capture();
  assert.equal(image.error, undefined);
  assert.equal(image.windowIdentity, key);
  const [width, height, r, g, b] = (await f.send("inspect " + image.jpegBase64)).split(" ").map(Number);
  assert.deepEqual([width, height], [image.width, image.height]);
  assert.ok(r > 245 && g < 10 && b < 10);
  console.log("PASS WGC", { width, height, elapsedMs: image.elapsedMs });
} finally {
  await f.stop();
}

const marker = await fixture({ marker: "合成窓だけで視覚の動作を確認します。" });
try {
  const image = await marker.capture();
  assert.equal(image.windowIdentity, marker.initial.key);
  const ink = Number(await marker.send("ink " + image.jpegBase64));
  assert.ok(ink > 100 && ink < 5000, String(ink));
  console.log("PASS marker window", { ink });
} finally {
  await marker.stop();
}
