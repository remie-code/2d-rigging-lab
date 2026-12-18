import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inspectLiveSpout2Sender, inspectSpout2Sender } from "./spout2-inspect";

const { execFile, spawn } = vi.hoisted(() => ({ execFile: vi.fn(), spawn: vi.fn() }));
vi.mock("node:child_process", () => ({ execFile, spawn }));
const name = "RiggingLab-Stage-test-a";
const absent = { state: "absent", name };
const present = { state: "present", name, width: 1080, height: 1280, dxgiFormat: 28 };

function inspect(stdout: string, stderr = "", error: Error | null = null) {
  execFile.mockImplementationOnce((_path, _args, _options, done) => done(error, stdout, stderr));
  return inspectSpout2Sender("sender.exe", name);
}

describe("Spout2 sender inspection", () => {
  beforeEach(() => { execFile.mockReset(); });

  it.each([absent, present])("accepts one matching $state record from a bounded probe", async (record) => {
    await expect(inspect(JSON.stringify(record) + "\r\n")).resolves.toEqual(record);
    expect(execFile).toHaveBeenCalledWith("sender.exe", ["inspect", name],
      expect.objectContaining({ windowsHide: true, timeout: 5000, maxBuffer: 4096 }), expect.any(Function));
  });

  it("rejects invalid names without invoking a helper", async () => {
    await expect(inspectSpout2Sender("sender.exe", "RiggingLab-Stage-../file")).rejects.toThrow();
    expect(execFile).not.toHaveBeenCalled();
  });

  it.each(["", "bad", JSON.stringify(absent) + "\n" + JSON.stringify(present),
    JSON.stringify({ ...absent, name: "other" }), JSON.stringify({ ...absent, width: 1080 }),
    JSON.stringify({ ...present, height: 0 }), JSON.stringify({ ...present, dxgiFormat: null })])(
    "does not grant a name on a malformed or ambiguous response (%s)", async (reply) => {
      await expect(inspect(reply)).rejects.toThrow();
    }
  );

  it("rejects even a matching absent record after timeout, nonzero exit or diagnostic", async () => {
    const ok = JSON.stringify(absent);
    await expect(inspect(ok, "", Object.assign(new Error(), { killed: true }))).rejects.toThrow(/timed out/);
    await expect(inspect(ok, "", new Error("exit 1"))).rejects.toThrow(/exit 1/);
    await expect(inspect(ok, "inconsistent")).rejects.toThrow(/inconsistent/);
  });
});

function monitor() {
  const stdin = Object.assign(new EventEmitter(), { end: vi.fn(), destroy: vi.fn() });
  const child = Object.assign(new EventEmitter(), {
    stdin, stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn()
  });
  const exit = (code = 0) => { child.emit("close", code, null); };
  child.kill.mockImplementation(() => { exit(1); return true; });
  spawn.mockReturnValue(child);
  const failed = vi.fn();
  const probe = inspectLiveSpout2Sender("sender.exe", name, failed);
  const send = (line = JSON.stringify(present)) => child.stdout.write(line + "\r\n");
  return { child, stdin, probe, exit, send, failed };
}

describe("live Spout2 inspection", () => {
  beforeEach(() => { spawn.mockReset(); vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it.each([false, true])("holds the texture until close and sends one instruction (recover=%s)", async (recover) => {
    const { probe, child, stdin, exit, failed } = monitor();
    expect(spawn).toHaveBeenCalledWith("sender.exe", ["inspect-live", name],
      expect.objectContaining({ windowsHide: true, stdio: "pipe" }));
    const line = JSON.stringify(present);
    child.stdout.write(line.slice(0, 11));
    child.stdout.write(line.slice(11) + "\r\n");
    await expect(probe.ready).resolves.toEqual(present);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(child.kill).not.toHaveBeenCalled();
    expect(stdin.end).not.toHaveBeenCalled();
    const closed = vi.fn();
    const closing = Promise.all([probe.close(recover), probe.close(!recover)]).then(closed);
    await Promise.resolve();
    expect(closed).not.toHaveBeenCalled();
    expect(stdin.end.mock.calls).toEqual([recover ? ["recover\n"] : []]);
    exit();
    await closing;
    expect(failed).not.toHaveBeenCalled();
  });

  it("cancels a pending inspection with EOF and no recovery command", async () => {
    const { probe, stdin, exit } = monitor();
    const ready = expect(probe.ready).rejects.toThrow();
    const closing = probe.close(false);
    exit();
    await Promise.all([ready, closing]);
    expect(stdin.end.mock.calls).toEqual([[]]);
  });

  it.each(["malformed", "wrong sender", "early close", "timeout"])(
    "rejects invalid startup and refuses recovery after %s", async (mode) => {
      const { probe, stdin, child, send, exit } = monitor();
      const ready = expect(probe.ready).rejects.toThrow();
      if (mode === "malformed") send("{");
      if (mode === "wrong sender") send(JSON.stringify({ ...present, name: name + "_1" }));
      if (mode === "early close") exit();
      if (mode === "timeout") {
        await vi.advanceTimersByTimeAsync(5000);
        expect(child.kill).toHaveBeenCalledOnce();
      }
      await ready;
      await expect(probe.close(true)).rejects.toThrow();
      expect(stdin.end).not.toHaveBeenCalledWith("recover\n");
    }
  );

  it("reports unexpected exit once and refuses to treat its missing handle as a recovery", async () => {
    const { probe, send, exit, failed, stdin } = monitor();
    send();
    await probe.ready;
    exit(1);
    await expect(probe.close(true)).rejects.toThrow();
    expect(failed).toHaveBeenCalledOnce();
    expect(stdin.end).not.toHaveBeenCalledWith("recover\n");
  });

  it.each(["diagnostic", "duplicate", "pipe"])("revokes a live probe on %s without issuing recovery", async (mode) => {
    const { probe, send, child, failed, stdin } = monitor();
    send();
    await probe.ready;
    if (mode === "diagnostic") child.stderr.write("inconsistent mapping");
    if (mode === "duplicate") send();
    if (mode === "pipe") child.stdin.emit("error", new Error("pipe closed"));
    await expect(probe.close(true)).rejects.toThrow();
    expect(failed).toHaveBeenCalledOnce();
    expect(stdin.end).not.toHaveBeenCalled();
  });

  it("bounds the shutdown wait and reports a failed recovery instead of claiming success", async () => {
    const { probe, child, send } = monitor();
    send();
    await probe.ready;
    const closing = expect(probe.close(true)).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(5000);
    await closing;
    expect(child.kill).toHaveBeenCalledOnce();
  });
});
