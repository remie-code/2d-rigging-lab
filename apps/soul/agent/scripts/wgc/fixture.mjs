import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { captureWindow } from "../../src/eyes/window-capture.mjs";
import { resolveWindowTarget } from "../../src/eyes/window-target.mjs";

export async function fixture({ listed = false, marker = null } = {}) {
  const child = spawn("powershell.exe", [
    "-NoLogo", "-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File",
    fileURLToPath(new URL("./fixture.ps1", import.meta.url)), ...(listed ? ["-Listed"] : [])
  ], { windowsHide: true, stdio: ["pipe", "pipe", "inherit"] });
  const title = `Soul WGC fixture ${child.pid}  `;
  const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const closed = new Promise(resolve => child.once("close", resolve));
  child.stdin.on("error", () => {});
  child.on("error", () => { child.stdout.destroy(); });

  async function send(command) {
    const timer = setTimeout(() => child.kill(), 8000);
    try {
      if (command) child.stdin.write(command + "\n");
      const line = await replies.next();
      if (line.done) throw new Error("Fixture exited");
      return line.value;
    } finally { clearTimeout(timer); }
  }

  async function target(hwnd) {
    const result = await resolveWindowTarget(title);
    if (result.target?.pid !== child.pid || result.target.hwnd !== hwnd) {
      throw new Error(`Unexpected fixture identity: ${JSON.stringify(result)}`);
    }
    return result.target;
  }

  async function stop() {
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 1500);
    try { return await closed; } finally { clearTimeout(timer); }
  }

  try {
    const initial = await target(await send());
    if (marker) await send("marker " + Buffer.from(marker, "utf8").toString("base64"));
    const capture = () => captureWindow(title, { target: initial });
    return { send, target, stop, initial, capture };
  } catch (err) {
    await stop();
    throw err;
  }
}
