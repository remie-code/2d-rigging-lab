import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createHandNative, MissingHandModelError, type HandNativeSession } from "./hand-native";

const fixture = fileURLToPath(new URL("./hand-native.fixture.mjs", import.meta.url));
const directory = path.dirname(fixture);
const model = path.join(directory, "external model.onnx");
const sessions: HandNativeSession[] = [];
vi.mock("node:child_process", async importOriginal => {
  const node = await importOriginal<typeof import("node:child_process")>();
  return { spawn: vi.fn((file: string, args: string[]) => {
    if (args[1] === "invalid-args") throw new Error("not-for-diagnostics");
    if (args[1] === "missing") return node.spawn(file + ".missing", args, { windowsHide: true });
    return node.spawn(process.execPath, [fixture, ...args], { windowsHide: true });
  }) };
});

beforeEach(() => {
  vi.stubEnv("RUNTIME_PLAYER_HAND_DIR", directory);
  vi.stubEnv("RUNTIME_PLAYER_HAND_MODEL", model);
});

afterEach(async () => {
  await Promise.all(sessions.splice(0).map(session => session.stop()));
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const config = { packaged: false, resourcesPath: directory } as const;
const timeouts = { startMs: 1500, stallMs: 300, stopMs: 100, listMs: 1500 };
function launch(id: string, overrides = {}) {
  const native = createHandNative({ ...config, timeouts: { ...timeouts, ...overrides } });
  const onObservation = vi.fn();
  const onPreview = vi.fn();
  const session = native.start({ id, generation: 7, onObservation, onPreview });
  sessions.push(session);
  return { session, onObservation, onPreview };
}

it("enumerates exact device IDs without requiring a model or opening a camera", async () => {
  vi.stubEnv("RUNTIME_PLAYER_HAND_MODEL", undefined);
  const native = createHandNative({ ...config, packaged: true, defaultUserDataPath: directory });
  await expect(native.list()).resolves.toEqual([
    { id: "device#1", name: "カメラ" }, { id: "device#2", name: "カメラ" }
  ]);
  expect(spawn).toHaveBeenCalledWith(path.join(directory, "hand-tracking", "rtmw-camera.exe"),
    ["--list"], { windowsHide: true, shell: false });
  expect(() => launch("camera")).toThrow("Invalid hand runtime configuration");
  expect(spawn).toHaveBeenCalledTimes(1);
});

it("keeps packaged lookup outside slots and ignores both development overrides", async () => {
  const appDataPath = await mkdtemp(path.join(tmpdir(), "packaged-hands-"));
  const defaultUserDataPath = path.join(appDataPath, "@private-2d-rigging-lab", "runtime-player");
  const modelDir = path.join(defaultUserDataPath, "hand-tracking");
  const expected = path.join(modelDir, "end2end.onnx");
  const camera = { id: "one", generation: 7, onObservation: vi.fn(), onPreview: vi.fn() };
  try {
    const slot = path.join(defaultUserDataPath, "slots", "tracking-default", "hand-tracking");
    await mkdir(slot, { recursive: true });
    await writeFile(path.join(slot, "end2end.onnx"), "dummy");
    vi.stubEnv("RUNTIME_PLAYER_HAND_MODEL", path.join(slot, "end2end.onnx"));
    const native = createHandNative({ ...config, packaged: true, appDataPath, defaultUserDataPath });
    expect(() => native.start(camera)).toThrow(/%APPDATA%.*runtime-player.*hand-tracking.*end2end\.onnx/);
    expect(spawn).not.toHaveBeenCalled();
    await mkdir(modelDir);
    await writeFile(expected, "dummy");
    const session = native.start(camera);
    sessions.push(session);
    expect(spawn).toHaveBeenCalledWith(path.join(directory, "hand-tracking", "rtmw-camera.exe"),
      ["--camera", "one", "7", expected], { windowsHide: true, shell: false });
    await session.stop();
    await expect(session.closed).resolves.toBe("stopped");
  } finally {
    await rm(appDataPath, { recursive: true, force: true });
  }
});

it("never exposes a private data directory in the missing model notice", () => {
  const error = new MissingHandModelError(path.join(directory, "private-folder"), directory);
  expect(error.message).not.toContain("private-folder");
  expect(error.message).toContain("--user-data-dir");
});

it.each(["large", "invalid", "duplicate", "hang"])("bounds enumeration and sanitizes %s", async mode => {
  vi.stubEnv("HAND_LIST_TEST", mode);
  const native = createHandNative({ ...config, timeouts: { listMs: mode === "hang" ? 100 : 1500 } });
  await expect(native.list()).rejects.toThrow(/^Camera enumeration unavailable$/);
});

it("aborts enumeration, waits for close and ignores a pre-aborted request", async () => {
  vi.stubEnv("HAND_LIST_TEST", "hang");
  const native = createHandNative(config);
  const controller = new AbortController();
  const listing = native.list(controller.signal);
  controller.abort();
  await expect(listing).rejects.toThrow("Camera enumeration unavailable");
  await expect(native.list(controller.signal)).rejects.toThrow();
  expect(spawn).toHaveBeenCalledTimes(1);
});

it("rejects relative paths, control characters and missing IDs before spawn", () => {
  for (const id of ["", " ", "a\nb"]) expect(() => launch(id)).toThrow();
  vi.stubEnv("RUNTIME_PLAYER_HAND_MODEL", "relative.onnx");
  expect(() => launch("device")).toThrow();
  vi.stubEnv("RUNTIME_PLAYER_HAND_MODEL", model);
  vi.stubEnv("RUNTIME_PLAYER_HAND_DIR", "relative");
  expect(() => launch("device")).toThrow();
  expect(spawn).not.toHaveBeenCalled();
});

it("sanitizes synchronous spawn failures", () => {
  expect(() => launch("invalid-args")).toThrow(/^Hand runtime unavailable$/);
});

it("checks the QPC age, generation, sequence and LF limit before notifying the owner", async () => {
  const { session, onObservation } = launch("ordered");
  await vi.waitFor(() => expect(onObservation).toHaveBeenCalledTimes(2));
  expect(spawn).toHaveBeenCalledWith(path.join(directory, "rtmw-camera.exe"),
    ["--camera", "ordered", "7", model], { windowsHide: true, shell: false });
  expect(onObservation.mock.calls.map(([, , sample]) => sample.seq)).toEqual([2, 4]);
  for (const [bytes, transit, sample] of onObservation.mock.calls) {
    expect(JSON.parse(bytes.toString())).toEqual(sample);
    expect(transit).toBeGreaterThanOrEqual(800);
  }
  await Promise.all([session.stop(), session.stop()]);
  await expect(session.closed).resolves.toBe("stopped");
});

it("pairs either pipe order, discards previews after OFF and releases on EOF", async () => {
  const { session, onObservation, onPreview } = launch("preview", { stallMs: 2000 });
  session.setPreview(true);
  session.setPreview(true);
  await vi.waitFor(() => expect(onPreview).toHaveBeenCalledWith("/9j/2Q==", 1));
  expect(onObservation.mock.invocationCallOrder[0]).toBeLessThan(onPreview.mock.invocationCallOrder[0]!);
  session.setPreview(false);
  await vi.waitFor(() => expect(onObservation).toHaveBeenCalledTimes(2));
  session.setPreview(true);
  await vi.waitFor(() => expect(onPreview).toHaveBeenCalledWith("/9j/2Q==", 3));
  expect(onPreview).toHaveBeenCalledTimes(2);
  await session.stop();
});

it.each(["viewer", "stderr"])("keeps observations and EOF stop working after a %s fault", async fault => {
  const { session, onObservation, onPreview } = launch("preview", { stallMs: 2000 });
  if (fault === "viewer") onPreview.mockImplementation(() => { throw new Error("viewer closed"); });
  session.setPreview(true);
  await vi.waitFor(() => expect(onPreview).toHaveBeenCalledTimes(1));
  if (fault === "stderr") {
    const child = vi.mocked(spawn).mock.results[0]!.value;
    child.stderr.emit("error", new Error("preview pipe unavailable"));
  }
  // The fixture emits the next observation and a late JPEG when it receives "p".
  await vi.waitFor(() => expect(onObservation).toHaveBeenCalledTimes(2));
  expect(onObservation.mock.calls[1]![2].seq).toBe(2);
  expect(onPreview).toHaveBeenCalledTimes(1);
  await session.stop();
  await expect(session.closed).resolves.toBe("stopped");
});

it.each([
  ["missing", "unavailable"], ["exit0", "failed"], ["exit1", "failed"], ["exit2", "unavailable"],
  ["exit3", "inference"], ["exit4", "camera"], ["exit5", "stalled"], ["exit6", "failed"]
])("reports %s without native diagnostics", async (id, result) => {
  await expect(launch(id).session.closed).resolves.toBe(result);
});

it("counts partial line waiting toward age and expires startup", async () => {
  const { session, onObservation } = launch("late", { startMs: 600 });
  await expect(session.closed).resolves.toBe("stalled");
  expect(onObservation).not.toHaveBeenCalled();
});

it("times out a child that stops emitting observations", async () => {
  const { session, onObservation } = launch("one");
  await expect(session.closed).resolves.toBe("stalled");
  expect(onObservation).toHaveBeenCalledTimes(1);
});

it("forces termination if a child ignores EOF and confirms process exit", async () => {
  const { session } = launch("stuck");
  const child = vi.mocked(spawn).mock.results.at(-1)!.value;
  expect(child.pid).toBeGreaterThan(0);
  await session.stop();
  await expect(session.closed).resolves.toBe("stopped");
  expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
});
