import { readFileSync, writeFileSync } from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import { analyzeFrame, compositeStraight, decodePng, encodePng } from "./check.mjs";

const { file, size, referencePng } = workerData;
const save = (suffix, bytes) => writeFileSync(file.slice(0, -5) + suffix + ".png", bytes, { flag: "wx" });
const received = readFileSync(file);
let reference;
if (referencePng !== undefined) {
  const bytes = readFileSync(referencePng);
  save(".sender", bytes);
  reference = decodePng(bytes, size);
}
const stats = analyzeFrame(received, size, reference);
save("", encodePng(received, size));
for (const bg of ["black", "white"]) {
  save("." + bg, encodePng(compositeStraight(received, bg), size));
}
parentPort.postMessage(stats);
