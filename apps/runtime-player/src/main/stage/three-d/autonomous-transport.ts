import type { Stage3dMotionApproval } from "../../controllers/autonomous/control-channel/stage3d-motion-assets";
import { parseCapabilities, prepareApproval } from "./autonomous-approval";
import type {
  ThreeDAutonomousCapabilities, ThreeDAutonomousChannel, ThreeDAutonomousEvent, ThreeDAutonomousFrame,
  ThreeDAutonomousGesture, ThreeDConfigure
} from "./three-d-runtime";
import type { Message } from "./wire";

type Request = (type: string, fields: object, expected: string, apply: (message: Message) => void) => Promise<void>;

function counter(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export class AutonomousTransport implements ThreeDAutonomousChannel {
  private state: "idle" | "activating" | "active" | "closed" = "idle";
  private cancel: (() => void) | undefined;
  private notify: ((gesture: ThreeDAutonomousGesture) => void) | undefined;
  private lastFrame = -1;
  private sending = false;
  private latest: { frame: ThreeDAutonomousFrame; sampled: number } | undefined;

  constructor(
    private readonly config: ThreeDConfigure,
    private readonly claim: () => boolean,
    private readonly request: Request,
    private readonly fail: (error: Error) => void,
    private readonly now: () => number,
    private readonly supportsGazeEpoch: boolean
  ) {}

  async activate(approval: Stage3dMotionApproval, notify?: (gesture: ThreeDAutonomousGesture) => void) {
    if (this.state !== "idle" || !this.claim()) throw new Error("3D input is already bound or closed");
    this.state = "activating";
    // Closing an old selection must not block its replacement on a slow file read or child ACK.
    const cancelled = new Promise<never>((_, reject) => {
      this.cancel = () => reject(new Error("3D activation cancelled"));
    });
    try {
      const capabilities = await Promise.race([this.load(structuredClone(approval)), cancelled]);
      this.checkActivating();
      this.notify = notify;
      this.state = "active";
      return capabilities;
    } catch (error) {
      this.state = "closed";
      throw error;
    } finally {
      this.cancel = undefined;
    }
  }

  private checkActivating() {
    if (this.state !== "activating") throw new Error("3D activation cancelled");
  }

  private async load(approval: Stage3dMotionApproval): Promise<ThreeDAutonomousCapabilities> {
    const { pages, issue, longPath } = await prepareApproval(approval, this.config);
    const speechIds: string[] = [], neutralIds: string[] = [];
    let model: Omit<ThreeDAutonomousCapabilities, "speechIds" | "neutralIds"> | undefined;
    for (const page of pages) {
      this.checkActivating();
      const final = page === pages.at(-1);
      await this.request("autonomousActivate", { approval: page, final }, "autonomousActivated", message => {
        const { speechIds: speech, neutralIds: neutral, ...caps } = parseCapabilities(message, page, final, longPath);
        if (model && JSON.stringify(model) !== JSON.stringify(caps)) {
          throw new Error("3D model capabilities changed during activation");
        }
        model = caps;
        speechIds.push(...speech);
        neutralIds.push(...neutral);
      });
    }
    if (!model) throw new Error("Missing 3D model capabilities");
    return { ...model, speechIds, neutralIds, ...(issue && { profileIssue: issue }) };
  }

  sendEvent(event: ThreeDAutonomousEvent): boolean {
    if (this.state !== "active") return false;
    // Write in call order. Waiting for play's ACK could delay cancel past the next render.
    void this.request("autonomousEvent", { event }, "autonomousEventAck", () => {}).catch(this.fail);
    return true;
  }

  sendFrame(frame: ThreeDAutonomousFrame): boolean {
    if (this.state !== "active" || !counter(frame.frameSeq) || frame.frameSeq <= this.lastFrame) return false;
    if (frame.gaze?.epoch !== undefined && !counter(frame.gaze.epoch)) return false;
    this.lastFrame = frame.frameSeq;
    if (this.sending) this.latest = { frame: structuredClone(frame), sampled: this.now() };
    else this.write(frame);
    return true;
  }

  private write(frame: ThreeDAutonomousFrame) {
    // Legacy StageWire requires exactly three gaze fields, including on a deferred write.
    if (frame.gaze && !this.supportsGazeEpoch) {
      const { x, y, strength } = frame.gaze;
      frame = { ...frame, gaze: { x, y, strength } };
    }
    this.sending = true;
    void this.request("autonomousFrame", { frame }, "autonomousFrameAck", () => {
      this.sending = false;
      const next = this.latest;
      this.latest = undefined;
      // Match Unity's input watchdog. Do not re-open a released mouth after an IPC stall.
      if (this.state === "active" && next && this.now() - next.sampled < 250) this.write(next.frame);
    }).catch(this.fail);
  }

  gesture({ owner, generation, selectionSeq, gestureId }: Message) {
    if (this.state !== "active") return;
    if (!counter(owner) || !counter(generation) || !counter(selectionSeq) || typeof gestureId !== "string" || !gestureId) {
      throw new Error("Invalid 3D gesture notification");
    }
    this.notify?.({ owner, generation, selectionSeq, gestureId });
  }

  close() {
    this.state = "closed";
    this.notify = undefined;
    this.latest = undefined;
    this.cancel?.();
  }
}
