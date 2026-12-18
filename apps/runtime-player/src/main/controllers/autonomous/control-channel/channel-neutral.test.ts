import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import { NeutralChannelState, parseNeutralRequest } from "./channel-neutral-state";
import { RuntimePlayerControlChannelServer } from "./channel-server";
import { dispatchControlChannelRequest } from "./channel-request-dispatch";
import { createControlChannelWebSocketUrl } from "./channel-url";
import { RuntimePlayerControlChannelOverlayStore } from "./control-channel-overlay-store";
import { neutralAttentionValues, neutralFocusValues, neutralParticipationValues } from "./neutral-context";
import schema from "../../../control-channel/contract/channel-intent-neutral-payload-schema.json";
import examples from "../../../control-channel/contract/channel-exchange-examples.json";

const context = { attention: "game", focus: "focused", participation: "listening" } as const;
const set = { op: "set", generation: 7, context } as const;
const clear = { op: "clear", generation: 7 } as const;

it("matches the JSON vocabulary and the silent set → gesture → clear exchange", () => {
  const axes = schema.$defs.context.properties;
  expect(axes.attention.enum).toEqual(neutralAttentionValues);
  expect(axes.focus.enum).toEqual(neutralFocusValues);
  expect(axes.participation.enum).toEqual(neutralParticipationValues);
  const messages = examples.neutralPath.messages.map((entry) => entry.message);
  const state = new NeutralChannelState();
  const send = vi.fn();
  const request = (index: number) => {
    const response = dispatchControlChannelRequest({
      text: JSON.stringify(messages[index]), accepting: true, getCurrentSlots: () => null,
      receivedAtMs: 0, defaultWindowMs: 1000, acceptsNeutral: (value) => state.accepts(1, value)
    });
    if (response.kind !== "reply" || !response.neutral) throw new Error("Missing neutral write.");
    expect(response.reply).toEqual(messages[index + 1]);
    state.apply(1, response.neutral, send);
  };
  request(0);
  expect(send).not.toHaveBeenCalled();
  expect(state.current?.reportGesture("../invalid")).toBe(false);
  expect(state.current?.reportGesture("none")).toBe(false);
  expect(state.current?.reportGesture("brief-glance")).toBe(true);
  expect(send.mock.calls).toEqual([[messages[2]]]);
  request(3);
  expect(state.current).toBeNull();
});

it("does not restore a retired owner after disconnect or let a failed observation affect playback", () => {
  const state = new NeutralChannelState();
  state.apply(1, set, vi.fn());
  state.apply(2, set, () => { throw new Error("socket closed"); });
  expect(state.current?.reportGesture("glance")).toBe(false);
  expect(state.current?.context).toEqual(context);
  state.disconnect(2);
  expect(state.accepts(1, { ...set, generation: 99 })).toBe(false);
  expect(state.current).toBeNull();
  state.apply(3, clear, vi.fn());
  expect(state.accepts(3, set)).toBe(false);
  expect(state.accepts(3, { ...set, generation: 8 })).toBe(true);
});

it("rejects requests for a disabled or closed channel without a write", () => {
  const input = {
    text: JSON.stringify({ v: 1, id: "optional", kind: "intent.neutral", payload: set }),
    getCurrentSlots: () => null, receivedAtMs: 0, defaultWindowMs: 1000
  };
  for (const accepting of [false, true]) {
    const response = dispatchControlChannelRequest({ ...input, accepting });
    expect(response).toMatchObject({
      kind: "reply", reply: { result: "rejected", error: { code: accepting ? "unknownKind" : "channelClosed" } }
    });
    expect(response).not.toHaveProperty("neutral");
  }
});

it("rejects incomplete, unknown or non-state fields and unsafe generations", () => {
  for (const attention of neutralAttentionValues) for (const focus of neutralFocusValues) {
    for (const participation of neutralParticipationValues) {
      const valid = { ...set, context: { attention, focus, participation } };
      expect(parseNeutralRequest(valid)).toEqual(valid);
    }
  }
  for (const bad of [
    null, [], {}, { ...set, op: "play" }, { ...set, gestureId: "guess" }, { ...clear, context },
    { ...set, context: null }, { ...set, context: { attention: "partner" } },
    { ...set, context: { ...context, speaker: "who" } },
    ...Object.keys(context).map((key) => ({ ...set, context: { ...context, [key]: "bad" } })),
    ...[0, -1, 0.5, NaN, Infinity, 2 ** 53, "7"].map((generation) => ({ ...clear, generation }))
  ]) expect(parseNeutralRequest(bad)).toBeNull();
});

const clients: ChildProcess[] = [];
let server: RuntimePlayerControlChannelServer;
afterEach(async () => {
  for (const child of clients.splice(0)) child.kill();
  await server?.close();
});

async function start(enabled = true) {
  server = new RuntimePlayerControlChannelServer({
    overlayStore: new RuntimePlayerControlChannelOverlayStore(), port: 0,
    ...(enabled ? { neutral: new NeutralChannelState() } : {})
  });
  const opened = await server.open();
  if (opened.kind !== "open") throw new Error("Test channel did not open.");
  const url = createControlChannelWebSocketUrl({ port: opened.port, token: server.token });
  return async () => {
    const driver = new URL("../../../../../../soul/agent/src/channel/neutral-channel-driver.fixture.mjs", import.meta.url);
    const child = fork(driver, [url], { execArgv: [] });
    clients.push(child);
    const next = async () => (await once(child, "message"))[0];
    const send = (command: object | string) => {
      const result = next();
      child.send(command);
      return result;
    };
    expect(await send("connect")).toEqual({ connected: 1 });
    return { next, send };
  };
}

it("uses the real Soul client and Player socket, isolating scene and connection generations", async () => {
  const connect = await start();
  const old = await connect();
  const state = server.neutral!;
  expect(await old.send(set)).toEqual({ result: "accepted", connectionGeneration: 1 });
  const first = state.current!;
  expect(first).toMatchObject({ generation: 7, connectionGeneration: 1, context });
  const newContext = { ...context, participation: "speaking" };
  expect(await old.send({ ...set, context: newContext })).toMatchObject({ result: "accepted" });
  expect(first.reportGesture("stale")).toBe(false);
  const updated = state.current!;
  expect(updated.context).toEqual(newContext);
  const current = await connect();
  expect(await current.send({ ...set, context: {} })).toMatchObject({ result: "rejected", code: "invalidPayload" });
  expect(state.current).toBe(updated);
  expect(await current.send({ ...set, generation: 1 })).toMatchObject({ result: "accepted" });
  const owner = state.current!;
  expect(owner.connectionGeneration).toBe(2);
  expect(updated.reportGesture("retired")).toBe(false);
  for (const request of [clear, { ...set, generation: 99 }]) {
    expect(await old.send(request)).toMatchObject({ result: "rejected", code: "invalidPayload" });
  }
  const observed = current.next();
  expect(owner.reportGesture("brief-glance")).toBe(true);
  expect(await observed).toEqual({ gesture: { context, generation: 1, connectionGeneration: 1, gestureId: "brief-glance" } });
  expect(await old.send("close")).toEqual({ closed: true });
  expect(state.current).toBe(owner);
  expect(await current.send(set)).toMatchObject({ result: "accepted" });
  expect(await current.send({ ...clear, generation: 1 })).toMatchObject({ result: "rejected" });
  expect(state.current?.generation).toBe(7);
  expect(await current.send(clear)).toMatchObject({ result: "accepted" });
  expect(await current.send(clear)).toMatchObject({ result: "accepted" });
  expect(await current.send(set)).toMatchObject({ result: "rejected" });
  expect(state.current).toBeNull();
  expect(await current.send({ ...set, generation: 8 })).toMatchObject({ result: "accepted" });
  const retired = state.current!;
  expect(await current.send("close")).toEqual({ closed: true });
  await vi.waitFor(() => expect(state.current).toBeNull());
  expect(await current.send("connect")).toEqual({ connected: 2 });
  expect(state.current).toBeNull();
  expect(await current.send(set)).toEqual({ result: "accepted", connectionGeneration: 2 });
  expect(retired.reportGesture("stale")).toBe(false);
  await server.close();
  expect(state.current).toBeNull();
});

it("keeps a server without a neutral consumer compatible and reports unsupported", async () => {
  const connect = await start(false);
  const client = await connect();
  expect(await client.send(set)).toEqual({ result: "unsupported", code: "unknownKind", connectionGeneration: 1 });
  expect(await client.send("close")).toEqual({ closed: true });
});
