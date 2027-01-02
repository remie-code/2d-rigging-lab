import { mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InputDelivery } from "../../../stage/three-d/input-delivery";
import type { ThreeDInputSample } from "../../../stage/three-d/three-d-runtime";
import { parseObservation } from "./observation";
import { ThreeDTracking } from "./three-d-tracking";

const required = [
  "jawOpen", "mouthFunnel", "mouthPucker", "mouthClose", "eyeBlink_L", "eyeBlink_R",
  "mouthSmile_L", "mouthSmile_R", "mouthStretch_L", "mouthStretch_R", "mouthLowerDown_L",
  "mouthLowerDown_R", "mouthUpperUp_L", "mouthUpperUp_R"
];
const channels = ["trackingStatus-1", ...required.map(name => name + "-42"), "extra-100"];
const pose = "=head#179,-3,1,0,0,-.1|leftEye#-5,2,1|rightEye#6,3,2|";
const packet = channels.join("|") + "|" + pose;
const lost = packet.replace("trackingStatus-1", "trackingStatus-0");
const other = packet.replace("179", "-179").replace(",0,0,-.1", ",.02,0,-.1")
  .replace("-5,2", "-3,2").replace("6,3", "10,3");

describe("original iFacialMocap packet", () => {
  it.each(["legacy", "v2", "v2 without prefix"])("separates status and raw axes for %s", version => {
    const raw = version === "legacy" ? packet : (version === "v2" ? "sendDataVersion=v2|" : "")
      + channels.map(field => field.replace("-", "&")).join("|") + "|" + pose;
    expect(parseObservation(raw)).toEqual({
      tracked: true,
      headDeg: { x: 179, y: -3, z: 1 }, positionM: { x: 0, y: 0, z: -.1 },
      leftEyeDeg: { x: -5, y: 2, z: 1 }, rightEyeDeg: { x: 6, y: 3, z: 2 },
      weights: [...required.map(name => ({ name, value: .42 })), { name: "extra", value: 1 }]
    });
    expect(parseObservation(raw.replace(/trackingStatus[-&]1/, "trackingStatus&0"))?.tracked).toBe(false);
  });

  it.each(required)("rejects a missing %s despite the extra weight", name => {
    expect(parseObservation(packet.replace(name + "-42|", ""))).toBeNull();
  });

  it("rejects partial, ambiguous, nonfinite and out-of-range packets", () => {
    const bad = [
      "", packet + "\0", packet + "\n", " ".repeat(4096) + packet, packet + "junk",
      packet.replace("trackingStatus-1|", ""), packet + "trackingStatus&0|", packet + "extra-0|",
      packet + "leftEye#1,2,3|", packet + "head#1,2,3,0,0,0|", packet.replace("leftEye#-5,2,1|", ""),
      packet.replace("-5,2,1", "-5,2"), packet.replace(",0,0,-.1", ",6,0,-8"),
      packet.replace("179", "720"), packet.replace("-5,2", "-5,,2"),
      ...["1.0", "01", "2", "true", "-1", "NaN", ""].map(v => packet.replace("Status-1", "Status-" + v)),
      ...["", "-1", "101", "1e99", "0x1", "1junk", "1.1.1"].map(v => packet.replace("extra-100", "extra-" + v)),
      ...["Infinity", "1e999", "NaN", "1x", "1\t"].map(v => packet.replace("179", v)),
      packet + "x".repeat(65) + "-0|", packet + "é-0|",
      packet + Array.from({ length: 242 }, (_, i) => "w" + i + "-1|").join("")
    ];
    for (const [index, value] of bad.entries()) expect(parseObservation(value), "case " + index).toBeNull();
  });
});

describe("3D tracking lifetime and front calibration", () => {
  let userDataPath: string;
  let now: number;
  let tracker: ThreeDTracking;
  let sent: ThreeDInputSample[];
  let release: () => void;

  beforeEach(async () => {
    userDataPath = await mkdtemp(join(tmpdir(), "tracking-3d-"));
    now = 0;
    tracker = new ThreeDTracking({ userDataPath, nowMs: () => now });
    sent = [];
    release = tracker.bind({ sendInput: sample => sent.push(sample), discardPendingInput() {} });
  });
  afterEach(async () => {
    release();
    vi.useRealTimers();
    await rm(userDataPath, { recursive: true, force: true });
  });

  function capture() {
    const pending = tracker.lookForward();
    for (let i = 0; i < 10; i++) {
      now += 90;
      tracker.observe(i % 2 ? other : packet);
    }
    return pending;
  }

  it("combines the count and time thresholds, wraps angles and keeps both eyes in memory", async () => {
    const pending = tracker.lookForward();
    for (let i = 0; i < 9; i++) {
      now = i * 100;
      tracker.observe(i % 2 ? other : packet);
    }
    expect(tracker.getStatus()).toMatchObject({ valid: false, calibrating: true });
    tracker.observe(other);
    expect((await pending).result).toBe("ok");
    tracker.observe(packet);
    expect(sent.at(-1)?.calibration).toEqual({
      revision: 1, valid: true, headDeg: { x: 180, y: -3, z: 1 },
      positionM: { x: .01, y: 0, z: expect.closeTo(-.1, 10) },
      leftEyeDeg: { x: -4, y: 2, z: 1 }, rightEyeDeg: { x: 8, y: 3, z: 2 }
    });
    expect(sent[0]?.calibration.valid).toBe(false);
    expect(await readdir(userDataPath)).toEqual([]);
    const next = tracker.lookForward();
    for (let i = 0; i < 11; i++) {
      now += 70;
      tracker.observe(packet);
    }
    expect(tracker.getStatus().calibrating).toBe(true);
    now += 100;
    tracker.observe(packet);
    expect((await next).result).toBe("ok");
    expect(tracker.getStatus().revision).toBe(2);
  });

  it.each([
    ["171", "0.14", "ok"],
    ["170.9999", "0.14", "unavailable"],
    ["171", "0.140001", "unavailable"]
  ])("checks the 8 degree and 4 cm boundaries at %s degrees, %s m", async (angle, position, expected) => {
    const pending = tracker.lookForward();
    tracker.observe(packet.replace(",-.1", ",0.10"));
    const next = packet.replace("179", angle).replace(",-.1", "," + position);
    for (let i = 0; i < 9; i++) {
      now += i === 0 ? 150 : 100;
      tracker.observe(next);
    }
    expect((await pending).result).toBe(expected);
  });

  it.each(["loss", "malformed", "head", "position", "gap", "disconnect", "timeout"])(
    "preserves the previous reference on %s", async reason => {
      vi.useFakeTimers();
      expect((await capture()).result).toBe("ok");
      const before = sent.at(-1)?.calibration;
      const pending = tracker.lookForward();
      tracker.observe(packet);
      if (reason === "loss") tracker.observe(lost);
      if (reason === "malformed") tracker.observe(packet + "junk");
      if (reason === "head") tracker.observe(packet.replace("179", "170"));
      if (reason === "position") tracker.observe(packet.replace(",0,0,-.1", ",.03,.03,-.1"));
      if (reason === "gap") {
        now += 151;
        tracker.observe(packet);
      }
      if (reason === "disconnect") tracker.reset();
      if (reason === "timeout") vi.advanceTimersByTime(2000);
      expect((await pending).result).toBe("unavailable");
      tracker.observe(packet);
      expect(sent.at(-1)?.calibration).toEqual(before);
    }
  );

  it("saves by profile, ignores late loads and restores the correct reference after restart", async () => {
    await tracker.setProfile("a");
    expect((await capture()).result).toBe("ok");
    tracker.observe(packet);
    const pose = sent.at(-1)!.calibration;
    await tracker.setProfile("b");
    tracker.observe(packet);
    expect(sent.at(-1)?.calibration.valid).toBe(false);
    await Promise.all([tracker.setProfile("a"), tracker.setProfile("b")]);
    expect(tracker.getStatus()).toMatchObject({ valid: false, profileId: "b", loading: false });
    const restarted = new ThreeDTracking({ userDataPath });
    restarted.bind({ sendInput: sample => sent.push(sample), discardPendingInput() {} });
    await restarted.setProfile("a");
    restarted.observe(packet);
    expect(sent.at(-1)?.calibration).toMatchObject({ ...pose, revision: expect.any(Number) });
    expect(await readdir(join(userDataPath, "three-d-calibration"))).toHaveLength(1);
  });

  it("leaves a corrupted profile untouched", async () => {
    await tracker.setProfile("a");
    expect((await capture()).result).toBe("ok");
    await tracker.setProfile(null);
    const dir = join(userDataPath, "three-d-calibration");
    const file = join(dir, (await readdir(dir))[0]!);
    await writeFile(file, "{");
    await tracker.setProfile("a");
    expect((await tracker.lookForward()).result).toBe("unavailable");
    expect(tracker.getStatus().valid).toBe(false);
    expect(await readFile(file, "utf8")).toBe("{");
  });

  it("does not publish a new revision if saving fails", async () => {
    await tracker.setProfile("a");
    expect((await capture()).result).toBe("ok");
    const before = tracker.getStatus().revision;
    const dir = join(userDataPath, "three-d-calibration");
    await rename(dir, dir + ".backup");
    await writeFile(dir, "blocked");
    expect((await capture()).result).toBe("unavailable");
    expect(tracker.getStatus()).toMatchObject({ valid: true, revision: before });
  });

  it("drops the old profile backlog and resumes with increasing sequences after input reset", async () => {
    const wire: Array<ThreeDInputSample & { ageMs: number }> = [];
    const delivery = new InputDelivery(input => wire.push(input), () => now, 1000);
    const unbind = tracker.bind({
      sendInput: sample => delivery.submit(sample),
      discardPendingInput: () => delivery.discardPending()
    });
    try {
      release(); // stale model cleanup
      tracker.observe(packet);
      tracker.observe(other);
      await tracker.setProfile("b");
      delivery.acknowledge(1);
      expect(wire.length).toBe(1);
      tracker.observe(lost);
      expect(tracker.getStatus().tracking).toBe("untracked");
      now += 251;
      tracker.observe("invalid");
      expect(tracker.getStatus().tracking).toBe("offline");
      tracker.reset();
      tracker.observe(packet);
      now += 44;
      delivery.acknowledge(2);
      expect(wire[2]?.ageMs).toBe(44);
      expect(wire[2]!.sampleSeq).toBeGreaterThan(wire[1]!.sampleSeq);
      expect(tracker.getStatus().tracking).toBe("tracked");
      unbind();
      tracker.observe(packet);
      delivery.acknowledge(3);
      expect(wire).toHaveLength(3);
      expect((await tracker.lookForward()).result).toBe("unavailable");
    } finally {
      delivery.suspend();
    }
  });

  it("applies stance changes to fresh input and keeps OFF across costume changes", () => {
    let enabled = true;
    const tracking = new ThreeDTracking({ userDataPath, nowMs: () => now, getTrackedStance: () => enabled });
    const normal: ThreeDInputSample[] = [];
    const furisode: ThreeDInputSample[] = [];
    const unbind = tracking.bind({ sendInput: s => normal.push(s), discardPendingInput() {} });
    tracking.observe(packet);
    now += 30;
    enabled = false;
    tracking.refreshMotionOptions();
    expect(normal.map(s => s.trackedStance)).toEqual([true, false]);
    expect(normal[1]?.observedMs).toBe(normal[0]?.observedMs);
    unbind();
    tracking.bind({ sendInput: s => furisode.push(s), discardPendingInput() {} });
    tracking.observe(other);
    now += 101;
    enabled = true;
    tracking.refreshMotionOptions();
    expect(furisode.map(s => s.trackedStance)).toEqual([false]);
    tracking.observe(packet);
    expect(furisode.map(s => s.trackedStance)).toEqual([false, true]);
    expect(normal).toHaveLength(2);
  });

  it("replaces only the queued direction, preserving raw axes, calibration and observation age", async () => {
    let mirror = false;
    tracker = new ThreeDTracking({ userDataPath, nowMs: () => now, getMotionMirror: () => mirror });
    const wire: Array<ThreeDInputSample & { ageMs: number }> = [];
    const delivery = new InputDelivery(input => wire.push(input), () => now, 1000);
    const unbind = tracker.bind({
      sendInput: sample => delivery.submit(sample),
      discardPendingInput: () => delivery.discardPending()
    });
    try {
      expect((await capture()).result).toBe("ok");
      delivery.acknowledge(1);
      expect(wire[1]?.motionMirror).toBe(false);
      const calibration = wire[1]!.calibration;
      tracker.observe(other);
      const observedMs = now;
      now += 24;
      mirror = true;
      tracker.refreshMotionOptions();
      tracker.refreshMotionOptions();
      delivery.acknowledge(2);
      expect(wire[2]).toEqual({ ...parseObservation(other), observedMs, sampleSeq: 12, calibration,
        blinkCalibration: { leftMin: 0, leftMax: 1, rightMin: 0, rightMax: 1 },
        ageMs: 24, motionMirror: true, trackedStance: true });
      tracker.observe(packet);
      now += 101;
      mirror = false;
      tracker.refreshMotionOptions();
      delivery.acknowledge(3);
      expect(wire).toHaveLength(3);
      tracker.observe(packet);
      expect(wire[3]).toMatchObject({ motionMirror: false, calibration });
      tracker.reset();
      mirror = true;
      tracker.refreshMotionOptions();
      delivery.acknowledge(4);
      expect(wire).toHaveLength(4);
    } finally {
      unbind();
      delivery.suspend();
    }
  });
});
