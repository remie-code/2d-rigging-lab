import { execFile, spawn } from "node:child_process";

import { isValidRuntimePlayerSlotName } from "../../profile-slots/slot-name";

export type Spout2SenderInspection =
  | { readonly state: "absent"; readonly name: string }
  | {
      readonly state: "present";
      readonly name: string;
      readonly width: number;
      readonly height: number;
      readonly dxgiFormat: number;
    };

function validateName(name: string) {
  const prefix = "RiggingLab-Stage-";
  if (!name.startsWith(prefix) || !isValidRuntimePlayerSlotName(name.slice(prefix.length))) {
    throw new Error("Invalid Spout2 sender name");
  }
}

/** Only an explicit, consistent reply from a successful probe grants the name. */
export async function inspectSpout2Sender(
  helperPath: string,
  name: string
): Promise<Spout2SenderInspection> {
  validateName(name);
  const output = await new Promise<string>((resolve, reject) => {
    execFile(helperPath, ["inspect", name], {
      windowsHide: true, timeout: 5000, maxBuffer: 4096, encoding: "utf8"
    }, (error, stdout, stderr) => {
      if (error || stderr.trim()) {
        const detail = error?.killed ? "timed out" : stderr.trim() || error?.message;
        reject(new Error(`Spout2 inspection failed: ${detail}`));
      } else {
        resolve(stdout);
      }
    });
  });
  return parseInspection(output, name);
}

function parseInspection(output: string, name: string): Spout2SenderInspection {
  const line = output.replace(/\r?\n$/, "");
  if (/[\r\n]/.test(line)) throw new Error("Unexpected Spout2 inspection output");
  const record = JSON.parse(line);
  if (record?.name === name) {
    if (record.state === "absent" && Object.keys(record).length === 2) {
      return { state: "absent", name };
    }
    const { width, height, dxgiFormat } = record;
    if (record.state === "present" && Object.keys(record).length === 5 &&
        Number.isSafeInteger(width) && width > 0 && Number.isSafeInteger(height) && height > 0 &&
        Number.isSafeInteger(dxgiFormat) && dxgiFormat > 0) {
      return { state: "present", name, width, height, dxgiFormat };
    }
  }
  throw new Error("Invalid Spout2 inspection response");
}

export interface LiveSpout2Inspection {
  readonly ready: Promise<Spout2SenderInspection>;
  close(recover: boolean): Promise<void>;
}

/** Keep the verified mapping open until EOF or an explicit recovery request.
 * A new helper must never be launched to recover a mapping found by name. */
export function inspectLiveSpout2Sender(
  helperPath: string,
  name: string,
  onFailure: (message: string) => void
): LiveSpout2Inspection {
  validateName(name);
  const child = spawn(helperPath, ["inspect-live", name], { windowsHide: true, stdio: "pipe" });
  let resolveReady!: (record: Spout2SenderInspection) => void;
  let rejectReady!: (error: Error) => void;
  const ready = new Promise<Spout2SenderInspection>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  let output = "";
  let received = false;
  let closing = false;
  let closed = false;
  let failure: Error | undefined;
  let completion: Promise<void> | undefined;
  const startup = setTimeout(() => fail(new Error("Spout2 live inspection timed out")), 5000);

  function terminate() {
    if (closed) return;
    child.stdin.destroy();
    child.kill();
  }

  function fail(error: Error) {
    if (failure) return;
    failure = error;
    clearTimeout(startup);
    terminate();
    if (!received) rejectReady(error);
    else if (!closing) onFailure(error.message);
  }

  child.on("error", fail);
  child.stdin.on("error", fail);
  child.stdout.on("error", fail);
  child.stderr.on("error", fail);
  child.stderr.on("data", chunk => {
    fail(new Error(`Spout2 live inspection failed: ${String(chunk).slice(0, 1024).trim()}`));
  });
  child.stdout.on("data", chunk => {
    if (failure || (closing && !received)) return;
    try {
      output += String(chunk);
      if (received || Buffer.byteLength(output) > 4096) {
        throw new Error("Unexpected Spout2 live inspection output");
      }
      if (!output.includes("\n")) return;
      const record = parseInspection(output, name);
      if (record.state !== "present") throw new Error("Missing Spout2 shared texture");
      received = true;
      clearTimeout(startup);
      resolveReady(record);
    } catch (error) {
      fail(error instanceof Error ? error : new Error(String(error)));
    }
  });
  const exited = new Promise<void>(resolve => {
    child.once("close", (code, signal) => {
      closed = true;
      if (!closing || code !== 0) fail(new Error(`Spout2 live inspection exited (${code ?? signal})`));
      resolve();
    });
  });

  async function finish(recover: boolean) {
    closing = true;
    clearTimeout(startup);
    if (!received) rejectReady(new Error("Spout2 live inspection cancelled"));
    if (!closed && !failure) {
      try {
        if (recover && received) child.stdin.end("recover\n");
        else child.stdin.end();
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)));
      }
    }
    let deadline: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        exited,
        new Promise<never>((_, reject) => {
          deadline = setTimeout(() => {
            terminate();
            reject(new Error("Spout2 live inspection shutdown timed out"));
          }, 5000);
        })
      ]);
      if (failure) throw failure;
    } finally {
      clearTimeout(deadline);
    }
  }

  return { ready, close: recover => completion ??= finish(recover) };
}
