import { createStageFrameGl } from "./runtimes/two-d/renderer/stage-frame-gl.fixture";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RenderScene } from "@private-2d-rigging-lab/render-core";
import { expect, it, onTestFinished, vi } from "vitest";
import { RuntimePlayerBrowserSourceSession } from "./main/broadcast-source/browser-source-session";
import { RuntimePlayerControlChannelServer } from "./main/controllers/autonomous/control-channel/channel-server";
import { createControlChannelWebSocketUrl } from "./main/controllers/autonomous/control-channel/channel-url";
import { registerInputBridgeHandlers } from "./main/controllers/tracking/input-bridge-handlers";
import { registerInputProfileBridgeHandlers } from "./main/controllers/tracking/input-profile-bridge-handlers";
import { createTemporaryDefaultInputProfile } from "./main/controllers/tracking/input-profiles/input-profile-defaults";
import { RuntimePlayerInputSessionState } from "./main/controllers/tracking/input-session-state";
import { RuntimePlayerVowelLipsyncState } from "./main/controllers/tracking/vowel-lipsync-estimator";
import { createAutonomousFrameHeart } from "./main/models/two-d/mapping/autonomous-frame-heart";
import { RuntimePlayerBodyFollowState } from "./main/models/two-d/mapping/body-follow-state";
import { RuntimePlayerLiveMappingState } from "./main/models/two-d/mapping/live-mapping-state";
import { ModelMappingProfileStore } from "./main/models/two-d/mapping/profiles/model-mapping-profile-store";
import {
  createModelMappingProfileTestParameter,
  createModelMappingProfileTestPayload
} from "./main/models/two-d/mapping/profiles/model-mapping-profile-test-fixtures.test-support";
import { createAutoMappingSlots } from "./main/models/two-d/mapping/runtime-export-auto-mapping";
import { composeRuntimePlayerInputSubsystem, type RuntimePlayerInputSubsystem } from "./main/role-composition/input-subsystem";
import { createStageOutput } from "./main/stage/stage-output";
import { registerRuntimeVariantBridgeHandlers } from "./main/variant-controller/runtime-variant-bridge-handlers";
import type { RuntimePlayerWindowSet } from "./main/window-management/runtime-player-windows";
import { RuntimePlayerWindowStateController } from "./main/window-state/window-state-controller";
import { createEmptyRuntimePlayerWindowStateDocument } from "./main/window-state/window-state-document";
import { RuntimePlayerWindowStateStore } from "./main/window-state/window-state-store";
import type { RuntimeExportLoadedPayload } from "./preload/runtime-export-bridge-contract";
import { createStaticStageCanvasRenderer } from "./runtimes/two-d/renderer/static-stage-canvas-renderer";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() } }));
const render = vi.hoisted(() => vi.fn<(scene: RenderScene) => void>());
vi.mock("@private-2d-rigging-lab/render-webgl2", () => ({
  createWebGl2RendererFromCanvas: () => ({ render, dispose: vi.fn() })
}));

// A single triangle fades linearly from opaque at rest to transparent at maximum input.
function model(name: string, axis: "face.angle.x" | "mouth.open"): RuntimeExportLoadedPayload {
  const yaw = axis === "face.angle.x";
  const parameterId = "param_" + name + (yaw ? "_yaw" : "_mouth");
  const max = yaw ? 30 : 1;
  const base = createModelMappingProfileTestPayload({
    packageId: "pkg_" + name,
    parameters: [createModelMappingProfileTestParameter(
      parameterId, yaw ? "Face Angle X" : "Mouth Open", axis, { min: yaw ? -30 : 0, max }
    )]
  });
  const page = {
    ...base.summary.texturePage, textureId: "tex_page",
    digest: { algorithm: "sha256", hex: "0".repeat(64) }
  };
  const bounds = { x: 0, y: 0, width: 1, height: 1 };
  const vertices = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }];
  const drawableId = "draw_" + name;
  const meshId = "mesh_triangle";
  const texture = { pageId: page.pageId, path: page.path, placementId: "place_triangle" };
  return {
    ...base,
    summary: { ...base.summary, drawableCount: 1, meshCount: 1 },
    texturePage: { metadata: page, bytes: new Uint8Array([255, 255, 255, 255]) },
    artifacts: {
      manifest: { ...base.artifacts.manifest, texturePages: [page] },
      atlas: { sourceSignature: { digest: "fnv1a32:0123abcd" }, pages: [page] },
      model: {
        ...base.artifacts.model,
        canvas: { coordinateSystem: "canvas-y-down-v1", bounds },
        modelBounds: bounds, texturePages: [page],
        renderAssumptions: { alphaMode: "straight-alpha-v1" },
        dynamicsSolver: {
          solverVersion: "runtime-dynamics-chain-v1", fixedStepMs: 1000 / 60,
          resetPolicy: "reset-to-default-parameters-v1"
        },
        drawables: [{ drawableId, meshId, texture, bounds, baseVisible: true, visible: true, opacity: 1, baseDrawOrder: 0 }],
        meshes: [{
          meshId, drawableId, vertices, atlasUvs: vertices, triangles: [[0, 1, 2]],
          vertexStableIds: ["vtx_0", "vtx_1", "vtx_2"]
        }],
        drawOrder: [{ drawableId, drawOrder: 0 }],
        masks: [], rigControls: [], dynamicsGroups: [],
        keyforms: [{
          evaluator: "linear-1d-v1", keyformSetId: "keyset_fade", targetId: drawableId,
          targetKind: "drawable", targetProperty: "opacity", parameterId,
          keys: [{ value: 0, statePatch: 1 }, { value: max, statePatch: 0 }],
          compositionMode: "replace", compositionOrder: 0
        }]
      }
    }
  } as unknown as RuntimeExportLoadedPayload;
}

function setup(role: "trackingHost" | "autonomousHost") {
  const callbacks = new Map<number, FrameRequestCallback>();
  let handle = 0;
  vi.stubGlobal("window", {
    devicePixelRatio: 1, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    requestAnimationFrame: (fn: FrameRequestCallback) => {
      callbacks.set(++handle, fn);
      return handle;
    },
    cancelAnimationFrame: (id: number) => callbacks.delete(id)
  });
  const gl = createStageFrameGl();
  const canvas = { getContext: () => gl, addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement;
  const renderer = createStaticStageCanvasRenderer(canvas, { fixedCanvasSize: { width: 64, height: 64 } });
  const userDataPath = join(tmpdir(), "controller-two-d-" + randomUUID());
  const closed = { isDestroyed: () => true };
  const windows = { controlWindow: closed, stageWindow: closed } as unknown as RuntimePlayerWindowSet;
  const windowState = new RuntimePlayerWindowStateController({
    store: new RuntimePlayerWindowStateStore({ windowStateFilePath: join(userDataPath, "window.json") }),
    snapshot: { document: createEmptyRuntimePlayerWindowStateDocument(), warningMessages: [], state: "missing" }
  });
  let input: RuntimePlayerInputSubsystem;
  const output = createStageOutput({
    windows, windowState,
    browserSourceServer: new RuntimePlayerBrowserSourceSession({ token: "fixture" }),
    runtimeVariantBridge: registerRuntimeVariantBridgeHandlers({ windows }),
    onCaptureStateChanged: vi.fn(), onStageWindowReopened: vi.fn(),
    getInputSubsystem: () => input
  });
  const live = output.liveParameters;
  const deliver = vi.fn(renderer.setLiveParameterFrame.bind(renderer));
  output.connectOutput({
    publishRuntimeExportLoaded: payload => renderer.setPayload(payload),
    clearRuntimeExport: () => renderer.clear(),
    publishLiveParameterFrame: deliver,
    clearLatestFrame: () => renderer.clearLiveParameterFrame(),
    publishStageDisplayState: vi.fn(), publishActiveVariantSelection: vi.fn(), publishDynamicsTuningProfile: vi.fn()
  });
  const state = new RuntimePlayerInputSessionState({ nowMs: () => 1016, getLocalIpCandidates: () => [] });
  let now = 1_800_000_000_000;
  let tick: (() => void) | undefined;
  input = composeRuntimePlayerInputSubsystem(role, {
    windows, userDataPath,
    liveParameters: live,
    liveMappingState: new RuntimePlayerLiveMappingState(),
    bodyFollowState: new RuntimePlayerBodyFollowState(),
    vowelLipsyncState: new RuntimePlayerVowelLipsyncState(),
    modelMappingProfileStore: new ModelMappingProfileStore({ userDataPath }),
    resetStageMotion: output.resetStageMotion,
    requestStageMotionRepublish: output.requestStageMotionRepublish,
    registerInputBridgeHandlers: options => registerInputBridgeHandlers({ ...options, state }),
    registerInputProfileBridgeHandlers: options => ({
      ...registerInputProfileBridgeHandlers(options),
      getActiveInputProfile: async () => createTemporaryDefaultInputProfile()
    }),
    createAutonomousFrameHeart: options => createAutonomousFrameHeart({
      ...options, now: () => now,
      setIntervalFn: fn => {
        tick = fn;
        return 1 as unknown as ReturnType<typeof setInterval>;
      },
      clearIntervalFn: () => { tick = undefined; }
    })
  });
  onTestFinished(() => {
    input.clearRuntimeExport();
    output.dispose();
    renderer.dispose();
    vi.unstubAllGlobals();
    render.mockClear();
  });

  let slots: ReturnType<typeof createAutoMappingSlots> | null = null;
  function detach() {
    slots = null;
    input.clearRuntimeExport();
    input.clearLiveParameterFrame();
    output.clearRuntimeExport();
  }
  async function attach(payload: RuntimeExportLoadedPayload) {
    await input.setRuntimeExportPayload(payload);
    slots = createAutoMappingSlots(payload);
    input.clearLiveParameterFrame();
    output.publishRuntimeExportLoaded(payload);
    await input.publishLatestParameterFrame();
  }
  function draw() {
    expect(callbacks.size).toBe(1);
    const pending = [...callbacks.values()];
    callbacks.clear();
    pending[0]!(performance.now());
  }
  return {
    input, state, attach, detach, draw, live, renderer, deliver, callbacks,
    getCurrentSlots: () => slots, nowMs: () => now,
    advance(ms: number) {
      now += ms;
      if (!tick) throw new Error("Autonomous controller stopped");
      tick();
      draw();
    }
  };
}

function triangle() {
  const drawables = render.mock.calls.at(-1)?.[0].drawables;
  expect(drawables).toHaveLength(1);
  return drawables![0]!;
}

it("remaps a calibrated head sample on exchange and ignores old package and old load frames at both boundaries", async () => {
  const { state, input, attach, detach, draw, callbacks, live, deliver, renderer } = setup("trackingHost");
  const remote = { address: "127.0.0.1", port: 49983 };
  state.recordReceivedFrame({ rawFrame: "=head#0,5,0,1,2,3|", remote, receivedAtMs: 1000 });
  expect(state.captureLookForward().result).toBe("captured");
  state.recordReceivedFrame({ rawFrame: "=head#0,-10,0,4,5,6|", remote });
  const first = model("first", "face.angle.x");
  const second = model("second", "face.angle.x");
  await attach(first);
  expect(live.getLatestFrame()?.parameterValues).toEqual({ param_first_yaw: 15 });
  draw();
  expect(triangle()).toMatchObject({ drawableId: "draw_first", opacity: 0.5 });

  // Change only the package, then only the load time. Leave a live draw pending on each exchange.
  for (const payload of [second, { ...second, loadedAtIso: "2026-06-23T01:00:00.000Z" }]) {
    await input.publishLatestParameterFrame();
    const stale = live.getLatestFrame()!;
    expect(callbacks.size).toBe(1);
    detach();
    expect(callbacks.size).toBe(0);
    expect(render.mock.calls.at(-1)?.[0].drawables).toEqual([]);

    await attach(payload);
    const current = live.getLatestFrame();
    expect(current?.parameterValues).toEqual({ param_second_yaw: 15 });
    expect(triangle()).toMatchObject({ drawableId: "draw_second", opacity: 1 });
    deliver.mockClear();
    live.publishFrame(stale);
    expect(deliver).not.toHaveBeenCalled();
    expect(live.getLatestFrame()).toBe(current);
    draw();
    expect(triangle()).toMatchObject({ drawableId: "draw_second", opacity: 0.5 });
    renderer.setLiveParameterFrame(stale);
    expect(callbacks.size).toBe(0);
  }
  await input.publishLatestParameterFrame();
  expect(callbacks.size).toBe(1);
  await input.disconnect();
  expect(callbacks.size).toBe(0);
  expect(live.getLatestFrame()).toBeNull();
  expect(triangle()).toMatchObject({ drawableId: "draw_second", opacity: 1 });
});

it("keeps one local Channel across exchange, drops old drives and releases the new drive on socket close", async () => {
  const { input, attach, detach, advance, nowMs, getCurrentSlots, live } = setup("autonomousHost");
  const server = new RuntimePlayerControlChannelServer({
    port: 0, overlayStore: input.getControlChannelOverlayStore()!, getCurrentSlots, nowMs
  });
  let client: WebSocket | undefined;
  try {
    const opened = await server.open();
    if (opened.kind !== "open") throw new Error("Missing local Channel");
    const socket = new WebSocket(createControlChannelWebSocketUrl({ port: opened.port, token: server.token }));
    client = socket;
    const messages: unknown[] = [];
    socket.addEventListener("message", event => messages.push(JSON.parse(event.data)));
    await vi.waitFor(() => expect(messages[0]).toMatchObject({ kind: "server.hello" }));
    async function drive(id: string, value: number, writable = true) {
      socket.send(JSON.stringify({ v: 1, id, kind: "intent.set", payload: { slotId: "mouth-open", value, ttlMs: 5000 } }));
      const reply = writable
        ? { replyTo: id, result: "accepted" }
        : { replyTo: id, result: "rejected", error: expect.objectContaining({ code: "slotNotWritable" }) };
      await vi.waitFor(() => expect(messages).toContainEqual(expect.objectContaining(reply)));
    }
    await attach(model("first", "mouth.open"));
    await drive("first", 0.75);
    advance(250);
    expect(live.getLatestFrame()?.parameterValues).toEqual({ param_first_mouth: 0.75 });
    expect(triangle()).toMatchObject({ drawableId: "draw_first", opacity: 0.25 });
    detach();
    await drive("detached", 1, false);
    expect(live.getLatestFrame()).toBeNull();
    await attach(model("second", "mouth.open"));
    advance(16);
    expect(triangle()).toMatchObject({ drawableId: "draw_second", opacity: 1 });
    await drive("second", 0.5);
    advance(250);
    expect(live.getLatestFrame()?.parameterValues).toEqual({ param_second_mouth: 0.5 });
    expect(triangle().opacity).toBeCloseTo(0.5);
    socket.close();
    await vi.waitFor(() => expect(server.getState().kind).toBe("open"));
    advance(100);
    expect(triangle().opacity).toBeGreaterThan(0.5);
    expect(triangle().opacity).toBeLessThan(1);
    advance(300);
    expect(triangle().opacity).toBe(1);
  } finally {
    client?.close();
    await server.close();
  }
});
