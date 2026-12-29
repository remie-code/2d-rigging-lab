import assert from "node:assert/strict";
import { setImmediate as tick } from "node:timers/promises";
import { createCockpitServer } from "./cockpit-server.mjs";
import { createLongTermRuntime } from "../long-term-intuition/runtime.mjs";
import { createLongTermIntuitionFixture } from "../long-term-intuition/fixtures.mjs";
import { createFireOrchestrator } from "../mind/fire-orchestrator.mjs";
import { MODEL_IDENTITIES } from "../mind/model-identity.mjs";
import { prepareVisionInput } from "../mind/vision-input.mjs";

export function eightLines(first, last) {
  return [first, ...Array.from({ length: 6 }, (_, i) => "途中の発言" + (i + 1)), last];
}

// Real local server, venue lifecycle, matcher, thinking, fire and recall desk.
// Substitute the diary index, judgments, providers, audio devices and speech.
export async function launch(t, options = {}) {
  const state = {
    identity: MODEL_IDENTITIES.chappy, available: true, vc: "first", settings: {},
    events: [], queries: [], inputs: [], spoken: [], matches: [], starts: [], stops: 0
  };
  const { occurrence } = createLongTermIntuitionFixture();
  const server = createCockpitServer({
    currentRoleIdentity: () => state.identity,
    getLongTermMemoryPlace: () => {
      state.onPlace?.();
      return state.available
        ? { roleId: state.identity.id, dir: "fixture/" + state.identity.id, ready: Promise.resolve() } : null;
    },
    longTermRuntimeFactory: hooks => createLongTermRuntime({
      ...hooks,
      createIndex: ({ onStatus }) => ({
        async refresh(place) {
          state.starts.push(place.roleId);
          onStatus({ kind: "index", state: "preparing" });
          if (state.waitRefresh) await state.waitRefresh;
          if (state.indexFailure) {
            onStatus({ kind: "index", state: "failed", reason: "index-failed" });
            return { ok: false, reason: "index-failed" };
          }
          onStatus({ kind: "index", state: "ready", device: "cuda", phase: "initial" });
          return { ok: true };
        },
        needsRefresh: () => false,
        async match(place, input) {
          state.matches.push(input);
          if (state.waitMatch) await state.waitMatch;
          const { experienceId, fragmentId, revision } = occurrence;
          return { ok: true, candidates: [{ experienceId, fragmentId, revision, sentenceStart: 0, similarity: .8, z: 9 }] };
        },
        async readPassage() {
          const { date, source, excerpt } = occurrence;
          return { date, source, excerpt };
        },
        async isCurrent() {
          if (state.waitCheck) await state.waitCheck;
          state.onCheck?.();
          return true;
        },
        close() { state.stops++; }
      })
    }),
    onLongTermIntuition: event => state.events.push(event),
    selfFireInitialEnabled: true,
    speakNowJudge: async () => ({ choice: "wait" }),
    decisionsApiKeyProvider: () => ({ ok: false, reason: "fixture" }),
    enumerateDevicesImpl: async () => ({ devices: ["Mic"], inputFormat: "fixture", error: null }),
    listAudioDevicesImpl: async () => ({ devices: [] }),
    listWindowsImpl: async () => ({ windows: [] }),
    recallJudge: async ({ questions }) => ({
      answers: { [questions[0].name]: { type: "predicate", probability: 0 } }
    }),
    recallRunner: async job => {
      state.queries.push(job.request);
      if (state.waitRecall) await state.waitRecall;
      return state.recallResult ?? { found: false, summary: "" };
    },
    pipelineFactory: () => ({ async start() {}, async dispose() {}, streamMs: () => 0, stats: () => ({}) }),
    experiences: { discord: {
      prep: { get: () => ({}), set: () => ({ ok: true }) },
      visionTarget: { get: () => null, set: () => ({ ok: true }) },
      vc: { join() {}, leave() {}, move() {}, list: () => ({ ok: true, channels: [] }) },
      chat: { list: () => ({ ok: true, channels: [] }), select() {} },
      connectionStatus: () => state.vc ? "joined" : "outside",
      voiceChannelKey: () => state.vc,
      async openEntrance(_, venue) {
        state.discord = venue;
        const ears = venue.createEars();
        await ears.start();
        return { ok: true, ears };
      },
      closeEntrance() {}
    } },
    fireOrchestratorFactory(hooks) {
      state.hooks = hooks;
      return createFireOrchestrator({
        ...hooks, body: false,
        session: { async ask(content, opts) {
          const { input, included } = prepareVisionInput(content, opts.visionInput);
          opts.visionInput?.onDispatch(included);
          state.inputs.push(JSON.stringify(input));
          return { replyText: await state.reply?.() ?? "<silent>" };
        } },
        speakImpl: async text => { state.spoken.push(text); return { timeline: [] }; }
      });
    },
    ...options
  });
  t.after(() => server.close());
  const url = await server.listen(0);
  const post = async (path, body = {}) => {
    const response = await fetch(url + path, {
      method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" }
    });
    const result = await response.json();
    assert.ok(response.ok, JSON.stringify(result));
    return result;
  };
  async function open(experience = "stream") {
    for (const [venue, preference] of Object.entries(state.settings)) {
      await post("/api/long-term-intuition", { venue, ...preference });
    }
    const result = await server.startStream({ device: "Mic", experience });
    assert.equal(result.ok, true, result.error);
    await tick();
  }
  const scope = () => state.hooks.getRecallScope(state.hooks.getBuffer());
  const say = (...texts) => {
    for (const text of texts) state.hooks.getBuffer().append({ startMs: 0, endMs: 1, text });
  };
  return { url, state, server, post, open, scope, say, occurrence };
}
