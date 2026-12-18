import { execFile } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";

const run = promisify(execFile);
const options = { windowsHide: true, timeout: 20000 };

function lastRecord(stdout) {
  return JSON.parse(stdout.trim().split(/\r?\n/).at(-1));
}

export async function probe(rgba, { width, height }) {
  const { isolated } = JSON.parse(readFileSync("build.json", "utf8"));
  const name = isolated?.namePrefix ?? "RiggingLab-W1-Remie2D";
  const exe = join(process.cwd(), "../../native/out", isolated?.senderExe ?? "probe.exe");
  function check(record) {
    if (record.name !== name || record.width !== width || record.height !== height) {
      throw new Error("Unexpected sender or dimensions: " + JSON.stringify(record));
    }
    return record;
  }

  const sender = run(exe, ["send", name, String(width), String(height)], options);
  const { stdin, stdout } = sender.child;
  const lines = createInterface({ input: stdout });
  // If the native process exits, its exit code and stderr explain the broken pipe.
  stdin.on("error", () => {});
  const timer = setInterval(() => {
    if (stdin.writable && !stdin.writableNeedDrain) stdin.write(rgba);
  }, 50);
  let receiver;
  try {
    const [line] = await Promise.race([once(lines, "line"), sender]);
    const ready = check(JSON.parse(line));
    receiver = run(exe, ["receive", name, "received.rgba", "10000"], options);
    const result = await Promise.race([receiver, sender]);
    const received = check(lastRecord(result.stdout));
    stdin.end();
    const sent = lastRecord((await sender).stdout);
    if (!(sent.submitted > 0)) throw new Error("No frames sent");
    return { ready, received, sent };
  } finally {
    clearInterval(timer);
    lines.close();
    if (sender.child.exitCode === null) sender.child.kill();
    if (receiver?.child.exitCode === null) receiver.child.kill();
  }
}
