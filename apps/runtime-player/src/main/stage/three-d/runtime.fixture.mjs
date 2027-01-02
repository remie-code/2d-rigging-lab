import assert from "node:assert/strict";
import { once } from "node:events";
import { appendFileSync } from "node:fs";
import { connect } from "node:net";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";

// Independent peer. Only synthetic fields are written to the temporary trace.
const [mode, trace] = process.argv.slice(2);
const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
const port = Number(arg("-stagePort"));
const session = arg("-stageSession");
const token = process.env.STAGE_TOKEN;
assert.ok(token && session && token !== session && !process.argv.includes(token));
const record = (event) => appendFileSync(trace, JSON.stringify(event) + "\n");
record({ pid: process.pid, port });
// Bound the fixture lifetime even if a failed test abandons a hanging child.
setTimeout(() => process.exit(91), 15000).unref();

const open = () => connect(port, "127.0.0.1");
const hello = { v: 1, session, token, seq: 1, type: "hello" };
if (mode === "intruders") {
  for (const wrong of [{ session: "obsolete" }, { token: "invalid" }, { type: "pong" }]) {
    const client = open();
    client.on("data", () => process.exit(92)); // No configuration before authentication.
    client.write(JSON.stringify({ ...hello, ...wrong }) + "\n");
    await once(client, "close");
  }
  record({ rejected: 3 });
}

const socket = open();
socket.setNoDelay(true);
const lines = createInterface({ input: socket });
let seq = 1;
let parentSeq = 0;
let config;
let frame;
let delayed;
let delayedHand;
let delayedFrame;
let delayedActivation;
const delayedEvents = [];
const autonomous = mode.startsWith("autonomous");
const supportsGazeEpoch = mode === "autonomous-gaze-epoch" ? true : mode === "autonomous-gaze-number" ? 1 : undefined;
let activated = false;
let enabled = false;

function line(type, fields = {}) {
  return JSON.stringify({ v: 1, session, seq: ++seq, type, ...fields }) + "\n";
}

function reportError(code, replyTo) {
  socket.write(line("error", { code, message: "private child details", replyTo }));
}

const greeting = JSON.stringify(hello) + "\n";
socket.write(greeting.slice(0, 4));
setImmediate(() => socket.write(greeting.slice(4)));

for await (const text of lines) {
  const request = JSON.parse(text);
  assert.equal(request.v, 1);
  assert.equal(request.session, session);
  assert.equal(request.seq, ++parentSeq);
  const { type, seq: replyTo, session: _, ...data } = request;
  if (type === "handInput") {
    const { generation, seq, ageUs } = request.observation;
    record({ type, generation, seq, ageUs, motionMirror: request.motionMirror });
  } else record({ type, ...data });
  switch (type) {
    case "configure": {
      assert.equal(replyTo, 1);
      config = request;
      frame = config.frame;
      if (mode === "startup-timeout") break;
      if (mode === "load-failed") {
        reportError("MODEL_LOAD", replyTo);
        break;
      }
      if (mode === "missing" || mode === "unknown-code") {
        reportError(mode === "missing" ? "MODEL_MISSING" : "private child code");
        break;
      }
      const wrong = {
        model: { modelId: "old" }, hash: { sha256: "0".repeat(64) },
        size: { pixelHeight: 1 }, sending: { enabled: true }, legacy: { supportsMotionMirror: undefined }
      }[mode];
      socket.write(line("ready", {
        replyTo, modelId: config.modelId, sha256: config.sha256, enabled, supportsMotionMirror: true,
        supportsTrackedStance: mode === "stance" || undefined,
        supportsHandTracking: mode.startsWith("hand-") || autonomous || undefined,
        supportsAutonomousV1: autonomous || (mode === "old-auto" ? 1 : undefined),
        supportsGazeEpoch,
        pixelWidth: frame.pixelWidth, pixelHeight: frame.pixelHeight, ...wrong
      }));
      break;
    }
    case "autonomousActivate": {
      assert.ok(autonomous && !activated && Buffer.byteLength(text) <= 65536);
      const { approval, final } = request;
      assert.equal(typeof final, "boolean");
      const capabilities = {
        speechIds: approval.speech.map(item => item.id), neutralIds: approval.neutral.map(item => item.id),
        fingers: true, sleeves: false, gaze: true, legs: !!approval.profileSha256, chinRight: false,
        faceRoles: ["Blink", "EyeSmile", "MouthSmile"]
      };
      if (mode === "autonomous-unapproved") capabilities.speechIds.push("unknown");
      if (mode === "autonomous-inconsistent") capabilities.fingers = final;
      if (mode === "autonomous-calibration-error" && approval.profileSha256) {
        capabilities.profileIssue = "private child details: " + approval.root;
        capabilities.legs = false;
      }
      activated = final;
      const response = { replyTo, final, capabilities };
      if (mode === "autonomous-activating") delayedActivation = response;
      else socket.write(line("autonomousActivated", response));
      break;
    }
    case "autonomousEvent":
      assert.ok(activated);
      if (mode === "autonomous-crash") process.exit(94);
      if (mode === "autonomous-disconnect") {
        assert.ok(enabled);
        socket.end();
        break;
      }
      delayedEvents.push(replyTo);
      if (mode !== "autonomous-fifo" || request.event.op === "cancel") {
        for (const seq of delayedEvents.splice(0)) socket.write(line("autonomousEventAck", { replyTo: seq }));
      }
      break;
    case "autonomousFrame": {
      assert.ok(activated);
      if (mode === "autonomous-silent") break;
      if (mode === "autonomous-bad-ack") {
        socket.write(line("autonomousEventAck", { replyTo }));
        break;
      }
      const { frameSeq, neutral, gaze } = request.frame;
      if (gaze && supportsGazeEpoch !== true) assert.deepEqual(Object.keys(gaze).sort(), ["strength", "x", "y"]);
      const gesture = neutral?.gestureId ? {
        owner: neutral.owner, generation: neutral.generation, selectionSeq: neutral.selectionSeq, gestureId: neutral.gestureId
      } : undefined;
      if ((mode === "autonomous-fifo" || mode.startsWith("autonomous-gaze-") ||
          mode === "autonomous-disconnect" || mode === "autonomous-crash") && frameSeq === 1) {
        delayedFrame = { replyTo, gesture };
      } else {
        socket.write(line("autonomousFrameAck", { replyTo }));
        if (gesture) socket.write(line("autonomousGestureStarted", gesture));
      }
      break;
    }
    case "output":
      if (!request.enabled && mode === "unconfirmed-release") {
        reportError("OUTPUT_FAILED", replyTo);
        break;
      }
      if (mode === "fatal-during-stop" && !request.enabled) {
        reportError("OUTPUT_FAILED");
        break;
      }
      enabled = request.enabled;
      if (enabled && mode === "conflict") {
        reportError("OUTPUT_CONFLICT", replyTo);
        break;
      }
      if (enabled && mode === "output-failed") {
        reportError("OUTPUT_FAILED");
        break;
      }
      if (mode === "abort" && !enabled) {
        socket.write(line("previewState", { visible: false }) +
          line("viewChanged", { baseRevision: config.revision, view: config.view }) +
          line("inputAck", { replyTo: delayed }));
      }
      socket.write(line("outputState", {
        replyTo, enabled,
        ...(enabled && {
          senderName: mode === "renamed" ? config.senderName + "_1" : config.senderName,
          pixelWidth: mode === "resized" ? 1 : frame.pixelWidth, pixelHeight: frame.pixelHeight
        })
      }));
      break;
    case "preview":
      socket.write(line("previewState", { replyTo, visible: request.visible }));
      break;
    case "view":
      socket.write(line("viewState", { replyTo, revision: request.revision }));
      break;
    case "frame":
      assert.equal(enabled, false);
      frame = request.frame;
      socket.write(line("frameState", { replyTo }));
      break;
    case "handInput": {
      const { generation, seq } = request.observation;
      const ack = { generation, seq };
      assert.equal(typeof request.motionMirror, "boolean");
      if (delayedHand && delayedHand.ack.generation !== generation) {
        socket.write(line("handAck", delayedHand));
        delayedHand = undefined;
      }
      if (mode === "hand-delay" && seq === 1) delayedHand = { replyTo, ack };
      else if (mode === "hand-wrong") {
        socket.write(line("handAck", { replyTo: replyTo - 1, ack }) +
          line("handAck", { replyTo, ack: { generation, seq: seq + 1 } }));
      } else if (mode !== "hand-silent") socket.write(line("handAck", { replyTo, ack }));
      break;
    }
    case "handStop":
      assert.ok(Number.isSafeInteger(request.generation));
      break;
    case "input":
      if (mode === "input-failed") {
        reportError("INPUT_INVALID", replyTo);
        break;
      }
      // Hold the first ACK until a control request proves it was not queued behind input.
      if (request.sampleSeq === 1) delayed = replyTo;
      else socket.write(line("inputAck", { replyTo }));
      break;
    case "ping": {
      if (mode === "fatal-release" || mode === "fatal-hang") {
        reportError("RENDER_FAILED");
        break;
      }
      if (mode === "silent") break;
      if (mode === "crash") process.exit(93);
      if (mode === "oversize") {
        socket.write(Buffer.alloc(65537, 32));
        break;
      }
      const wrong = {
        obsolete: { session: "obsolete" }, version: { v: 2 }, replay: { seq: 1 },
        skipped: { seq: 99 }, mismatched: { replyTo: replyTo - 1 }, transition: { type: "stopped" }
      }[mode];
      let notices = "";
      if (delayedActivation) {
        notices += line("autonomousActivated", delayedActivation);
        delayedActivation = undefined;
      }
      if (delayedFrame) {
        notices += line("autonomousFrameAck", { replyTo: delayedFrame.replyTo });
        if (delayedFrame.gesture) notices += line("autonomousGestureStarted", delayedFrame.gesture);
        delayedFrame = undefined;
      }
      if (mode === "notices") {
        notices += line("previewState", { visible: false });
        for (const baseRevision of [config.revision, config.revision + 1]) {
          notices += line("viewChanged", { baseRevision, view: config.view });
        }
      }
      if (delayed) {
        notices += line("inputAck", { replyTo: mode === "bad-ack" ? replyTo : delayed });
        delayed = undefined;
      }
      socket.write(notices + line("pong", { replyTo, ...wrong }));
      break;
    }
    case "stop":
      assert.equal(enabled, false);
      if (mode !== "ignore-stop") socket.write(line("stopped", { replyTo }));
      if (mode === "ignore-stop" || mode === "ignore-exit") {
        setInterval(() => {}, 1000);
      } else {
        socket.end();
      }
      break;
    default:
      throw new Error("Unknown request");
  }
}

if (mode.startsWith("fatal-") || mode === "autonomous-disconnect") {
  assert.ok(socket.readableEnded);
  assert.equal(enabled, true);
  record({ type: "eof", enabled });
  if (mode === "fatal-hang") {
    setInterval(() => {}, 1000);
  } else {
    // Simulate render-thread cleanup after loss of IPC, before normal process exit.
    await delay(50);
    enabled = false;
    record({ type: "released", enabled });
  }
  process.on("exit", code => record({ type: "exit", code }));
}
