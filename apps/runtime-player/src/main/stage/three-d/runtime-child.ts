import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer, type Socket } from "node:net";

import { encodeLine, JsonLineDecoder, type Message } from "./wire";

interface ChildEvents {
  authenticated(): void;
  receive(message: Message): void;
  disconnected(): void;
  exited(code: number | null): void;
  failed(error: Error): void;
}

/** Owns exactly one process. A connection is expendable until it proves possession of the token. */
export class RuntimeChild {
  private readonly session = randomBytes(16).toString("hex");
  private readonly token = randomBytes(32).toString("hex");
  private readonly server = createServer((socket) => this.accept(socket));
  private readonly candidates = new Set<Socket>();
  private child?: ChildProcess;
  private peer?: Socket;
  private disposed = false;
  private sent = 0;
  private received = 0;

  constructor(private readonly events: ChildEvents) {}

  get pid(): number {
    if (!this.child?.pid || this.disposed || this.child.exitCode !== null || this.child.signalCode !== null) {
      throw new Error("3D child is no longer running");
    }
    return this.child.pid;
  }

  get exitConfirmed(): boolean {
    const child = this.child;
    return !!child && (child.exitCode !== null || child.signalCode !== null);
  }

  start(executable: string, args: readonly string[] = []): void {
    this.server.on("error", () => this.events.failed(new Error("3D IPC listen failed")));
    this.server.listen(0, "127.0.0.1", () => {
      if (this.disposed) {
        this.server.close();
        return;
      }
      const address = this.server.address();
      if (!address || typeof address === "string") {
        this.events.failed(new Error("Missing 3D IPC port"));
        return;
      }
      try {
        const child = spawn(executable, [
          ...args, "-stagePort", String(address.port), "-stageSession", this.session
        ], {
          env: { ...process.env, STAGE_TOKEN: this.token },
          stdio: "ignore",
          shell: false
        });
        this.child = child;
        child.on("error", () => this.events.failed(new Error("3D child process error")));
        child.once("exit", (code) => this.events.exited(code));
      } catch {
        this.events.failed(new Error("Could not start 3D child process"));
      }
    });
  }

  send(type: string, fields: object = {}): number {
    if (!this.peer || this.peer.destroyed || this.disposed) throw new Error("3D IPC closed");
    const seq = this.sent + 1;
    this.peer.write(encodeLine({ ...fields, v: 1, session: this.session, seq, type }));
    this.sent = seq;
    return seq;
  }

  private accept(socket: Socket): void {
    if (this.disposed || this.peer) {
      socket.destroy();
      return;
    }
    const decoder = new JsonLineDecoder();
    this.candidates.add(socket);
    socket.setNoDelay(true);
    socket.once("close", () => {
      this.candidates.delete(socket);
      if (socket === this.peer && !this.disposed) this.events.disconnected();
    });
    socket.on("error", () => socket.destroy());
    socket.on("data", (data) => {
      try {
        decoder.push(data, (message) => {
          if (this.disposed || socket.destroyed) return;
          if (message.v !== 1 || message.session !== this.session ||
              message.seq !== this.received + 1 || typeof message.type !== "string") {
            throw new Error("Invalid 3D IPC version, session or sequence");
          }
          if (socket !== this.peer) {
            if (this.peer || message.type !== "hello" || message.token !== this.token ||
                message.replyTo !== undefined) {
              throw new Error("Invalid 3D IPC hello");
            }
            this.peer = socket;
            this.received++;
            this.candidates.delete(socket);
            this.stopListening();
            this.events.authenticated();
          } else {
            this.received++;
            this.events.receive(message);
          }
        });
      } catch (error) {
        socket.destroy();
        if (socket === this.peer) this.events.failed(error as Error);
      }
    });
  }

  private stopListening(): void {
    if (this.server.listening) this.server.close();
    for (const socket of this.candidates) socket.destroy();
    this.candidates.clear();
  }

  dispose(): void {
    this.disposed = true;
    this.stopListening();
    this.peer?.destroy();
  }

  async terminate(timeoutMs: number, graceMs: number): Promise<void> {
    this.dispose();
    const child = this.child;
    if (!child?.pid || this.exitConfirmed) return;
    // EOF lets Unity finish render-thread cleanup before relinquishing the sender.
    if (graceMs > 0 && await waitForExit(child, graceMs)) return;
    if (this.exitConfirmed) return;
    child.kill("SIGKILL");
    if (!await waitForExit(child, timeoutMs)) throw new Error("3D child exit not confirmed");
  }
}

function waitForExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  return new Promise(resolve => {
    const exited = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      child.removeListener("exit", exited);
      resolve(false);
    }, timeoutMs);
    child.once("exit", exited);
  });
}
