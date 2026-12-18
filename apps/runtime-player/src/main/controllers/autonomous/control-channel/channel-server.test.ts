import { setTimeout as delay } from "node:timers/promises";

import { afterEach, describe, expect, it } from "vitest";

import type {
  RuntimePlayerMappingSlot,
  RuntimePlayerMappingSlotId
} from "../../../../preload/model-mapping-bridge-contract";
import {
  RuntimePlayerControlChannelServer,
  type RuntimePlayerControlChannelServerState
} from "./channel-server";
import { RuntimePlayerControlChannelOverlayStore } from "./control-channel-overlay-store";

const TEST_TOKEN = "channel_token_fixture_1234567890ab";
const FIXED_NOW_MS = 10_000;

const runningServers: RuntimePlayerControlChannelServer[] = [];

afterEach(async () => {
  await Promise.all(runningServers.splice(0).map((server) => server.close()));
});

function writableSlot(
  slotId: RuntimePlayerMappingSlotId
): RuntimePlayerMappingSlot {
  return {
    slotId,
    label: slotId,
    group: "head",
    target: {
      parameterId: `param_${slotId}`,
      displayName: slotId,
      min: -30,
      max: 30,
      default: 0
    },
    enabled: true,
    invert: false,
    strength: 1,
    status: "mapped",
    warningMessages: []
  };
}

describe("RuntimePlayerControlChannelServer", () => {
  it("starts Closed and only listens after open()", async () => {
    const store = new RuntimePlayerControlChannelOverlayStore();
    const server = new RuntimePlayerControlChannelServer({
      overlayStore: store,
      token: TEST_TOKEN,
      port: 0
    });
    runningServers.push(server);

    expect(server.getState()).toStrictEqual({ kind: "closed" });

    const state = await server.open();
    expect(state.kind).toBe("open");
    expect(server.getState()).toMatchObject({
      kind: "open",
      port: expect.any(Number)
    });
  });

  it("is idempotent on repeated open()", async () => {
    const server = await startOpenServer();
    const firstPort = portOf(server.getState());
    const state = await server.open();
    expect(portOf(state)).toBe(firstPort);
  });

  it("announces server.hello immediately on connect and reports connected", async () => {
    const server = await startOpenServer();
    const socket = connect(server);
    const messages = collectMessages(socket);

    await waitForWebSocketOpen(socket);
    await waitFor(() =>
      messages.some((message) => message.kind === "server.hello")
    );

    expect(messages.find((message) => message.kind === "server.hello"))
      .toStrictEqual({
        v: 1,
        kind: "server.hello",
        payload: {
          protocol: 1,
          supportedKinds: [
            "intent.set",
            "intent.envelope",
            "intent.speech",
            "intent.speechStream",
            "intent.motion"
          ]
        }
      });
    await waitFor(() => server.getState().kind === "connected");
    expect(server.getState()).toMatchObject({
      kind: "connected",
      protocolVersion: 1
    });

    socket.close();
  });

  it("accepts a valid intent, correlates the reply, and writes the overlay", async () => {
    const store = new RuntimePlayerControlChannelOverlayStore();
    const server = await startOpenServer({ store });
    const socket = connect(server);
    const messages = collectMessages(socket);

    await waitForWebSocketOpen(socket);
    socket.send(JSON.stringify({
      v: 1,
      id: "req-42",
      kind: "intent.set",
      payload: { slotId: "head-horizontal", value: 0.4, ttlMs: 800 }
    }));

    await waitFor(() =>
      messages.some((message) => message.replyTo === "req-42")
    );
    expect(messages.find((message) => message.replyTo === "req-42"))
      .toStrictEqual({ v: 1, replyTo: "req-42", result: "accepted" });

    // Overlay written with drive expiry fixed at receivedAtMs + ttlMs.
    expect(store.snapshot(FIXED_NOW_MS + 500)).toStrictEqual({
      "head-horizontal": 0.4
    });
    // C5 §2.3 意図的置換: at expiry the slot ENTERS release (still present, easing to
    // the base) rather than snapping to {}. It is gone only after the release window.
    expect(store.snapshot(FIXED_NOW_MS + 800)).toStrictEqual({
      "head-horizontal": 0.4
    });
    expect(store.snapshot(FIXED_NOW_MS + 800 + 400)).toStrictEqual({});

    socket.close();
  });

  it("accepts an intent.envelope and writes a rising curve into the store", async () => {
    const store = new RuntimePlayerControlChannelOverlayStore();
    const server = await startOpenServer({ store });
    const socket = connect(server);
    const messages = collectMessages(socket);

    await waitForWebSocketOpen(socket);
    socket.send(JSON.stringify({
      v: 1,
      id: "req-env",
      kind: "intent.envelope",
      payload: {
        slotId: "head-horizontal",
        peak: 0.6,
        attackMs: 100,
        sustainMs: 400,
        decayMs: 200
      }
    }));

    await waitFor(() =>
      messages.some((message) => message.replyTo === "req-env")
    );
    expect(messages.find((message) => message.replyTo === "req-env"))
      .toStrictEqual({ v: 1, replyTo: "req-env", result: "accepted" });

    // setEnvelope wired with startAtMs = server nowMs (FIXED_NOW_MS). Mid-attack the
    // slot is between the base (0) and peak (smooth rise, not a snap)…
    const midAttack = store.snapshot(FIXED_NOW_MS + 50)["head-horizontal"] ?? 0;
    expect(midAttack).toBeGreaterThan(0);
    expect(midAttack).toBeLessThan(0.6);
    // …and holds at peak through the sustain window.
    expect(store.snapshot(FIXED_NOW_MS + 300)).toStrictEqual({
      "head-horizontal": 0.6
    });

    socket.close();
  });

  it("accepts an intent.speech and plays the mora timeline into the group evaluator", async () => {
    const store = new RuntimePlayerControlChannelOverlayStore();
    const server = await startOpenServer({
      store,
      getCurrentSlots: () => MOUTH_GROUP_SLOTS.map((slotId) => writableSlot(slotId))
    });
    const socket = connect(server);
    const messages = collectMessages(socket);

    await waitForWebSocketOpen(socket);
    socket.send(JSON.stringify({
      v: 1,
      id: "req-speech",
      kind: "intent.speech",
      payload: {
        timeline: [
          { timeMs: 0, vowel: "o", s: 0.7 },
          { timeMs: 120, vowel: "a", s: 0.8 }
        ]
      }
    }));

    await waitFor(() =>
      messages.some((message) => message.replyTo === "req-speech")
    );
    expect(messages.find((message) => message.replyTo === "req-speech"))
      .toStrictEqual({ v: 1, replyTo: "req-speech", result: "accepted" });

    // setSpeech wired with startAtMs = server nowMs (FIXED_NOW_MS). Mid-timeline the
    // mouth group is driven: mouth-open is between the base (0) and the scaled peak,
    // and the convex identity Σ(5 vowels) = mouth-open survives the wiring.
    const frame = store.snapshot(FIXED_NOW_MS + 100);
    const mouthOpen = frame["mouth-open"] ?? 0;
    expect(mouthOpen).toBeGreaterThan(0);
    expect(mouthOpen).toBeLessThanOrEqual(1);
    const vowelSum =
      (frame["mouth-vowel-a"] ?? 0) +
      (frame["mouth-vowel-i"] ?? 0) +
      (frame["mouth-vowel-u"] ?? 0) +
      (frame["mouth-vowel-e"] ?? 0) +
      (frame["mouth-vowel-o"] ?? 0);
    expect(vowelSum).toBeCloseTo(mouthOpen, 9);

    socket.close();
  });

  it("streams an utterance over intent.speechStream (open → append → end) into the same group evaluator, and intent.set mouth-open=0 stops it", async () => {
    const store = new RuntimePlayerControlChannelOverlayStore();
    const server = await startOpenServer({
      store,
      getCurrentSlots: () => MOUTH_GROUP_SLOTS.map((slotId) => writableSlot(slotId))
    });
    const events: string[] = [];
    server.onEvent((event) => {
      events.push(event.kind === "accepted" ? `accepted:${event.slotId}` : event.kind);
    });
    const socket = connect(server);
    const messages = collectMessages(socket);
    await waitForWebSocketOpen(socket);

    const send = async (id: string, payload: unknown): Promise<unknown> => {
      socket.send(JSON.stringify({ v: 1, id, kind: "intent.speechStream", payload }));
      await waitFor(() => messages.some((message) => message.replyTo === id));
      return messages.find((message) => message.replyTo === id);
    };

    expect(await send("req-open", { op: "open", utteranceId: "u-1" }))
      .toStrictEqual({ v: 1, replyTo: "req-open", result: "accepted" });
    expect(await send("req-append-1", {
      op: "append",
      utteranceId: "u-1",
      timeline: [
        { timeMs: 0, vowel: "o", s: 0.7 },
        { timeMs: 120, vowel: "a", s: 0.8 }
      ]
    })).toStrictEqual({ v: 1, replyTo: "req-append-1", result: "accepted" });

    // A non-continuing slice for the open utterance is refused (connection kept).
    expect(await send("req-append-bad", {
      op: "append",
      utteranceId: "u-1",
      timeline: [{ timeMs: 60, vowel: "i", s: 0.5 }]
    })).toMatchObject({ result: "rejected", error: { code: "invalidPayload" } });

    // The mouth is driven from t=0 = the open's acceptance (FIXED_NOW_MS), identity intact,
    // and — awaiting end — it holds the last vowel long after the data ran out.
    const mid = store.snapshot(FIXED_NOW_MS + 60);
    const midOpen = mid["mouth-open"] ?? 0;
    expect(midOpen).toBeGreaterThan(0);
    const vowelSum =
      (mid["mouth-vowel-a"] ?? 0) +
      (mid["mouth-vowel-i"] ?? 0) +
      (mid["mouth-vowel-u"] ?? 0) +
      (mid["mouth-vowel-e"] ?? 0) +
      (mid["mouth-vowel-o"] ?? 0);
    expect(vowelSum).toBeCloseTo(midOpen, 9);
    // (Domain A2: within the 2000ms safety net — past it the utterance would count as ended.)
    expect(store.snapshot(FIXED_NOW_MS + 1_500)["mouth-vowel-a"] ?? 0).toBeGreaterThan(0);

    // The barge-in release: intent.set mouth-open=0 stops the streaming utterance, so the
    // next append for it is accepted but ignored (no further accepted event).
    socket.send(JSON.stringify({
      v: 1,
      id: "req-close-mouth",
      kind: "intent.set",
      payload: { slotId: "mouth-open", value: 0, ttlMs: 400 }
    }));
    await waitFor(() => messages.some((message) => message.replyTo === "req-close-mouth"));
    expect(await send("req-append-late", {
      op: "append",
      utteranceId: "u-1",
      timeline: [{ timeMs: 6_000, vowel: "e", s: 0.9 }]
    })).toStrictEqual({ v: 1, replyTo: "req-append-late", result: "accepted" });
    expect(await send("req-end", { op: "end", utteranceId: "u-1" }))
      .toStrictEqual({ v: 1, replyTo: "req-end", result: "accepted" });
    expect(store.snapshot(FIXED_NOW_MS + 6_100)["mouth-vowel-e"] ?? 0).toBe(0);

    // Accepted mouth events: the append that landed + the intent.set. The ignored late
    // append and open/end surface none.
    expect(events.filter((event) => event === "accepted:mouth-open")).toHaveLength(2);

    socket.close();
  });

  it("rejects an unknown kind but keeps the connection usable", async () => {
    const server = await startOpenServer();
    const socket = connect(server);
    const messages = collectMessages(socket);

    await waitForWebSocketOpen(socket);
    socket.send(JSON.stringify({
      v: 1,
      id: "req-unknown",
      kind: "intent.wave",
      payload: {}
    }));

    await waitFor(() =>
      messages.some((message) => message.replyTo === "req-unknown")
    );
    expect(messages.find((message) => message.replyTo === "req-unknown"))
      .toMatchObject({
        result: "rejected",
        error: { code: "unknownKind" }
      });

    // Connection stayed open (§3.5): a follow-up valid intent still works.
    expect(socket.readyState).toBe(WebSocket.OPEN);
    socket.send(JSON.stringify({
      v: 1,
      id: "req-after",
      kind: "intent.set",
      payload: { slotId: "head-horizontal", value: 0.1 }
    }));
    await waitFor(() =>
      messages.some((message) => message.replyTo === "req-after")
    );
    expect(messages.find((message) => message.replyTo === "req-after"))
      .toMatchObject({ result: "accepted" });

    socket.close();
  });

  it("rejects a connection presenting a bad token", async () => {
    const server = await startOpenServer();
    const socket = connect(server, "wrong-token");

    await expect(waitForWebSocketOpen(socket)).rejects.toThrow();
    expect(server.getState().kind).toBe("open");
  });

  it("clears all overlays and returns to open on client disconnect", async () => {
    const store = new RuntimePlayerControlChannelOverlayStore();
    const server = await startOpenServer({ store });
    const socket = connect(server);
    const messages = collectMessages(socket);

    await waitForWebSocketOpen(socket);
    socket.send(JSON.stringify({
      v: 1,
      id: "req-live",
      kind: "intent.set",
      payload: { slotId: "head-horizontal", value: 0.4, ttlMs: 5000 }
    }));
    await waitFor(() =>
      messages.some((message) => message.replyTo === "req-live")
    );
    expect(store.snapshot(FIXED_NOW_MS + 100)).toStrictEqual({
      "head-horizontal": 0.4
    });

    socket.close();
    await waitFor(() => server.getState().kind === "open");
    // C5 §2.3 意図的置換: disconnect now releaseAll()s (server nowMs = FIXED_NOW_MS)
    // rather than clearAll(), so the slot EASES to the base over the release window
    // instead of snapping. Present-and-easing shortly after…
    const easing = store.snapshot(FIXED_NOW_MS + 100)["head-horizontal"] ?? 0;
    expect(easing).toBeGreaterThan(0);
    expect(easing).toBeLessThan(0.4);
    // …and back to the baseline (gone) after the full release window.
    expect(store.snapshot(FIXED_NOW_MS + 400)).toStrictEqual({});
  });

  it("supports the full manual lifecycle: open → close → reopen", async () => {
    const store = new RuntimePlayerControlChannelOverlayStore();
    const server = new RuntimePlayerControlChannelServer({
      overlayStore: store,
      token: TEST_TOKEN,
      port: 0,
      getCurrentSlots: () => [writableSlot("head-horizontal")],
      nowMs: () => FIXED_NOW_MS
    });
    runningServers.push(server);
    const states: RuntimePlayerControlChannelServerState[] = [];
    server.onStateChanged((state) => states.push(state));

    await server.open();
    expect(server.getState().kind).toBe("open");

    await server.close();
    expect(server.getState()).toStrictEqual({ kind: "closed" });

    const reopened = await server.open();
    expect(reopened.kind).toBe("open");

    // A client can connect after reopen.
    const socket = connect(server);
    await waitForWebSocketOpen(socket);
    await waitFor(() => server.getState().kind === "connected");
    socket.close();

    expect(states.map((state) => state.kind)).toContain("closed");
  });
});

async function startOpenServer(options: {
  readonly store?: RuntimePlayerControlChannelOverlayStore;
  readonly getCurrentSlots?: () => readonly RuntimePlayerMappingSlot[] | null;
} = {}): Promise<RuntimePlayerControlChannelServer> {
  const server = new RuntimePlayerControlChannelServer({
    overlayStore:
      options.store ?? new RuntimePlayerControlChannelOverlayStore(),
    token: TEST_TOKEN,
    port: 0,
    getCurrentSlots:
      options.getCurrentSlots ?? (() => [writableSlot("head-horizontal")]),
    nowMs: () => FIXED_NOW_MS
  });
  runningServers.push(server);
  await server.open();
  return server;
}

const MOUTH_GROUP_SLOTS: readonly RuntimePlayerMappingSlotId[] = [
  "mouth-open",
  "mouth-vowel-a",
  "mouth-vowel-i",
  "mouth-vowel-u",
  "mouth-vowel-e",
  "mouth-vowel-o"
];

function portOf(state: RuntimePlayerControlChannelServerState): number {
  if (state.kind === "closed") {
    throw new Error("Channel server is closed; no port.");
  }
  return state.port;
}

function connect(
  server: RuntimePlayerControlChannelServer,
  token = TEST_TOKEN
): WebSocket {
  const port = portOf(server.getState());
  const url = new URL(`ws://127.0.0.1:${port}/channel`);
  url.searchParams.set("token", token);
  return new WebSocket(url.toString());
}

function collectMessages(socket: WebSocket): Array<Record<string, unknown>> {
  const messages: Array<Record<string, unknown>> = [];
  socket.addEventListener("message", (event) => {
    messages.push(JSON.parse(String(event.data)) as Record<string, unknown>);
  });
  return messages;
}

async function waitForWebSocketOpen(socket: WebSocket): Promise<void> {
  if (socket.readyState === WebSocket.OPEN) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const onOpen = (): void => {
      cleanup();
      resolve();
    };
    const onError = (): void => {
      cleanup();
      reject(new Error("Control Channel WebSocket open failed."));
    };
    const cleanup = (): void => {
      socket.removeEventListener("open", onOpen);
      socket.removeEventListener("error", onError);
    };
    socket.addEventListener("open", onOpen);
    socket.addEventListener("error", onError);
  });
}

async function waitFor(
  predicate: () => boolean,
  timeoutMs = 1000
): Promise<void> {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    if (predicate()) {
      return;
    }
    await delay(10);
  }

  throw new Error("Timed out waiting for Control Channel server test condition.");
}
