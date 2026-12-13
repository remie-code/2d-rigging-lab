import assert from "node:assert/strict";
import { test } from "node:test";

import { createDirectAudioHistory } from "../ears/direct-audio-history.mjs";
import { createWindowAudioHistory } from "../ears/window-audio-history.mjs";
import { createTranscriptBuffer } from "../ears/transcript-buffer.mjs";
import { readWavPcm } from "../voice/wav-pcm.mjs";
import { createFireOrchestrator } from "./fire-orchestrator.mjs";

const sampleRate = 1000;
const timeOriginMs = 1_800_000_000_000;

function setup({ maxDurationMs = 180_000, ask, captureImpl } = {}) {
  let now = 100;
  let windowGeneration = 0;
  let peopleEnabled = true;
  let windowReason = null;
  let windowSource;
  const clock = () => now;
  const people = createDirectAudioHistory({ sampleRate, now: clock });
  const window = createWindowAudioHistory({ sampleRate, channels: 2, now: clock, timeOriginMs });
  people.configure({ enabled: true, maxDurationMs });
  window.configure({ enabled: true, maxDurationMs });
  windowSource = window;
  const buffer = createTranscriptBuffer();
  buffer.append({ startMs: 0, endMs: 100, text: "模擬 VC の文字" });
  const calls = [];
  const events = [];
  const session = {
    async ask(content, options) {
      calls.push({ content, options });
      return ask ? await ask(options) : accept(options);
    }
  };
  const fire = createFireOrchestrator({
    session,
    getBuffer: () => buffer,
    body: false,
    monotonicNowImpl: clock,
    getDirectAudioInput: () => peopleEnabled ? { source: people, isCurrent: () => peopleEnabled }
      : { source: null, reason: "disabled" },
    getWindowAudioInput: () => {
      const generation = windowGeneration;
      return windowReason ? { source: null, reason: windowReason }
        : { source: windowSource, isCurrent: () => generation === windowGeneration };
    },
    getVisionTarget: () => "試験窓",
    captureImpl,
    onTrace: (event) => events.push(event),
  });

  return {
    fire, people, window, calls, events,
    set time(ms) { now = ms; },
    pushVoice(ms, id, value = 1) {
      people.pushSpeaker(Buffer.alloc(ms * 2, value), id, null);
    },
    pushWindow(ms, value = 0, end = now) {
      window.pushPcm({ pcm: Buffer.alloc(ms * 4, value), endedAtMs: timeOriginMs + end });
    },
    switchWindow() { windowGeneration += 1; window.reset(); },
    set windowReason(reason) { windowReason = reason; },
    disablePeople() { peopleEnabled = false; people.configure({ enabled: false }); },
    failWindowPreparation() {
      windowSource = { ...window, snapshot() { throw new Error("private window filename"); } };
    },
    input(source) { return events.filter((row) => row.event === "llm.audio.input" && row.source === source); },
    outcome(source) { return events.filter((row) => row.event === "llm.audio.outcome" && row.source === source); },
  };
}

function accept(options, overrides = {}) {
  const audioInputs = options.audioSources?.map(({ source, audioClips, isAudioInputCurrent }) => {
    const status = overrides[source] ?? (isAudioInputCurrent() ? "sent" : "invalidated");
    return { source, status, clipCount: status === "sent" ? audioClips.length : 0 };
  });
  options.onTurnStarted?.({ audioInputs });
  return { replyText: "", audioInputs };
}

function clips(call, source) {
  return call.options.audioSources?.find((group) => group.source === source)?.audioClips ?? [];
}

test("窓だけでも発話推論に送り、実際に届いたゼロ PCM はステレオのまま保つ", async () => {
  const h = setup();
  h.disablePeople();
  h.switchWindow();
  h.time = 120;
  h.pushWindow(10);
  const { fireId } = await h.fire.fire();
  const [clip] = clips(h.calls[0], "window");
  assert.match(clip.label, /見ている窓の音.*\+0\.010〜\+0\.020 秒.*共通区間/);
  assert.deepEqual(readWavPcm(clip.wav), {
    sampleRate, channels: 2, bitsPerSample: 16, pcm: clip.wav.subarray(44)
  });
  assert.deepEqual(Buffer.from(readWavPcm(clip.wav).pcm), Buffer.alloc(40));
  assert.deepEqual(h.input("window"), [
    { event: "llm.audio.input", source: "window", fireId, status: "sent", seconds: 0.01, clipCount: 1, retentionLimited: false }
  ]);
  assert.equal(h.input("people")[0].status, "disabled");
  assert.equal(h.outcome("window")[0].status, "acknowledged");
  assert.match(h.calls[0].content, /模擬 VC の文字/);
});

test("VC の重なり、途中からの窓、遅着、片側の失敗に共通の時間軸を使う", async () => {
  let attempt = 0;
  const h = setup({
    maxDurationMs: 100,
    ask(options) {
      if (++attempt === 1) {
        const result = accept(options, { window: "preparation-failed" });
        h.time = 245;
        h.pushWindow(10, 7, 220);
        h.pushVoice(25, "late", 8);
        return result;
      }
      return accept(options);
    }
  });
  h.time = 220;
  h.pushVoice(50, "A"); // 170…220
  h.pushVoice(20, "B"); // 200…220
  h.pushWindow(10, 0, 210); // 200…210
  await h.fire.fire();
  const firstPeople = clips(h.calls[0], "people").map(({ label }) => label);
  assert.match(firstPeople[0], /話者 1.*\+0\.050〜\+0\.100 秒/);
  assert.match(firstPeople[1], /話者 2.*\+0\.080〜\+0\.100 秒/);
  assert.match(clips(h.calls[0], "window")[0].label, /\+0\.080〜\+0\.090 秒/);
  assert.equal(h.input("people")[0].speakerCount, 2);
  assert.equal(h.input("people")[0].retentionLimited, true);
  assert.equal(h.input("window")[0].status, "preparation-failed");
  assert.equal(h.outcome("window").length, 0);
  assert.equal(h.outcome("people")[0].status, "acknowledged");

  await h.fire.fire();
  const secondPeople = clips(h.calls[1], "people");
  assert.equal(secondPeople.length, 1);
  const secondWindow = clips(h.calls[1], "window");
  assert.equal(secondWindow.length, 1);
  assert.match(secondPeople[0].label, /\+0\.075〜\+0\.100 秒.*共通区間 \+0\.000〜\+0\.100 秒/);
  assert.match(secondWindow[0].label, /\+0\.055〜\+0\.075 秒.*共通区間 \+0\.000〜\+0\.100 秒/);
  assert.deepEqual(Buffer.from(readWavPcm(secondWindow[0].wav).pcm),
    Buffer.concat([Buffer.alloc(40), Buffer.alloc(40, 7)]));
  assert.equal(h.window.snapshot().segments.length, 0);
  assert.equal(h.people.snapshot().segments.length, 0);
});

for (const stage of ["capture", "before-send", "after-send", "snapshot-failure"]) {
  test(`窓の変更や失敗から人の送信を分ける (${stage})`, async () => {
    const h = setup({
      async captureImpl() {
        if (stage === "capture") { h.switchWindow(); h.pushWindow(1, 9); }
        return { jpegBase64: "AAAA", width: 1, height: 1, elapsedMs: 1 };
      },
      ask(options) {
        if (stage === "before-send") {
          h.switchWindow();
          h.windowReason = "disabled";
          h.window.configure({ enabled: false });
        }
        const result = accept(options);
        if (stage === "after-send") { h.switchWindow(); h.time = 125; h.pushWindow(5, 9); }
        return result;
      }
    });
    if (stage === "snapshot-failure") h.failWindowPreparation();
    h.time = 120;
    h.pushVoice(20, "A");
    h.pushWindow(20, 7);
    await h.fire.fire({ vision: true });

    assert.equal(h.input("people")[0].status, "sent");
    assert.equal(h.outcome("people")[0].status, "acknowledged");
    const status = stage === "after-send" ? "sent" : stage === "snapshot-failure" ? "preparation-failed" : "invalidated";
    assert.equal(h.input("window")[0].status, status);
    if (stage === "after-send") {
      assert.equal(h.outcome("window")[0].status, "invalidated");
      assert.deepEqual(h.window.snapshot().segments[0].pcm, Buffer.alloc(20, 9));
    }
    assert.equal(h.people.snapshot().segments.length, 0);
    assert.equal(h.calls[0].content[0].type, "image");
    assert.doesNotMatch(JSON.stringify(h.events), /private window filename/);
  });
}

test("窓取得状態と空の履歴を区別し、PCM を補わない", async () => {
  const h = setup();
  for (const reason of ["target-missing", "capture-failed", null]) {
    h.windowReason = reason;
    await h.fire.fire();
  }
  assert.deepEqual(h.input("window").map(({ status }) => status), ["target-missing", "capture-failed", "empty"]);
  assert.ok(h.calls.every((call) => clips(call, "window").length === 0));
});

test("推論失敗後の再試行は受理済みでも人・窓とも保持内の音を含む", async () => {
  let attempt = 0;
  const h = setup({ ask(options) {
    const result = accept(options);
    if (++attempt === 1) throw new Error("fixture inference failure");
    return result;
  } });
  h.time = 110;
  h.pushVoice(10, "A");
  h.pushWindow(10, 1);
  const failed = await h.fire.fire();
  assert.equal(failed.reason, "error");
  assert.equal(h.outcome("people")[0].status, "inference-failed");
  assert.equal(h.outcome("window")[0].status, "inference-failed");
  await h.fire.fire();
  assert.equal(h.input("people")[1].seconds, 0.01);
  assert.equal(h.input("window")[1].seconds, 0.01);
  assert.equal(h.window.snapshot().segments.length, 0);
});
