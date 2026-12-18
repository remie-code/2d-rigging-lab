import { TextDecoder } from "node:util";

export type Message = Record<string, unknown>;

const maxBytes = 64 * 1024; // LF is the delimiter, not part of the JSON record.
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function finite(_key: string, value: unknown): unknown {
  if (typeof value === "number" && !Number.isFinite(value)) {
    throw new Error("Non-finite 3D IPC value");
  }
  return value;
}

export function isObject(value: unknown): value is Message {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function encodeLine(message: Message): Buffer {
  if (!isObject(message)) throw new Error("Expected a 3D IPC object");
  const line = Buffer.from(JSON.stringify(message, finite) + "\n");
  if (line.length > maxBytes + 1) throw new Error("3D IPC line exceeds 64 KiB");
  return line;
}

export class JsonLineDecoder {
  private partial = Buffer.alloc(0);
  private used = 0;

  push(data: Buffer, receive: (message: Message) => void): void {
    let start = 0;
    while (start < data.length) {
      const lf = data.indexOf(10, start);
      const bytes = data.subarray(start, lf < 0 ? data.length : lf);
      const size = this.used + bytes.length;
      if (size > maxBytes) throw new Error("3D IPC line exceeds 64 KiB");
      if (lf < 0 || this.used) {
        if (this.partial.length < size) {
          const next = Buffer.allocUnsafe(Math.min(maxBytes, size * 2));
          this.partial.copy(next, 0, 0, this.used);
          this.partial = next;
        }
        bytes.copy(this.partial, this.used);
        this.used = size;
        if (lf < 0) return;
      }
      const line = this.used ? this.partial.subarray(0, size) : bytes;
      this.used = 0;
      start = lf + 1;
      let message: unknown;
      try {
        message = JSON.parse(utf8.decode(line), finite);
      } catch {
        // A JSON parser's diagnostic can include authentication or observation data.
        throw new Error("Invalid UTF-8 or JSON in 3D IPC");
      }
      if (!isObject(message)) throw new Error("Expected a 3D IPC object");
      receive(message);
    }
  }
}
