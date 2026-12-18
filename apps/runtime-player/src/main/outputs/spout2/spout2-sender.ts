import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

import type { StageFrame } from "../../../shared/stage-frame";

export function openSpout2Sender(
  helperPath: string,
  name: string,
  frame: StageFrame,
  onReady: () => void,
  onFailure: (error: unknown) => void
) {
  const { pixelWidth: width, pixelHeight: height } = frame;
  const child = spawn(helperPath, ["send", name, String(width), String(height)], {
    windowsHide: true
  });
  let stopping = false;
  let ready = false;
  let submitted = false;
  let detail = "";
  let pending: ((error?: Error | null) => void) | undefined;
  const closed = new Promise<void>((resolve) => {
    child.once("close", (code, signal) => {
      resolve();
      if (!stopping) {
        onFailure(new Error(`Spout2 sender exited (${code ?? signal}): ${detail.trim()}`));
      }
    });
  });
  child.on("error", onFailure);
  child.stdin.on("error", onFailure);
  child.stderr.on("error", onFailure);
  child.stderr.on("data", (chunk) => {
    detail = (detail + String(chunk)).slice(-1024);
  });
  const lines = createInterface({ input: child.stdout });
  lines.on("error", onFailure);
  lines.on("line", (line) => {
    if (stopping) return;
    try {
      const record = JSON.parse(line);
      if (ready || !submitted ||
          record.name !== name || record.width !== width || record.height !== height) {
        throw new Error("Spout2 sender name or size mismatch");
      }
      ready = true;
      onReady();
    } catch (error) {
      onFailure(error);
    }
  });

  return {
    // Resolve each image IPC only after the previous bytes left the pipe queue.
    write(bytes: Uint8Array): Promise<void> {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => done(new Error("Spout2 sender stalled")), 5000);
        function done(error?: Error | null) {
          clearTimeout(timer);
          pending = undefined;
          if (error) reject(error);
          else resolve();
        }
        pending = done;
        try {
          child.stdin.write(bytes, done);
          submitted = true;
        } catch (error) {
          clearTimeout(timer);
          pending = undefined;
          reject(error);
        }
      });
    },
    async stop() {
      if (!stopping) {
        stopping = true;
        pending?.();
        child.stdin.end();
      }
      // EOF allows normal sender deregistration. Do not hold up other routes
      // if a GPU call or a blocked pipe prevents the helper from reading it.
      const kill = setTimeout(() => {
        child.stdin.destroy();
        child.kill();
      }, 1000);
      let deadline: NodeJS.Timeout | undefined;
      try {
        await Promise.race([
          closed,
          new Promise<never>((_, reject) => {
            deadline = setTimeout(() => reject(new Error("Spout2 sender did not exit")), 2500);
          })
        ]);
      } finally {
        clearTimeout(kill);
        clearTimeout(deadline);
        lines.close();
      }
    }
  };
}
