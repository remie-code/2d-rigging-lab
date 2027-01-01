import { expect, it, vi } from "vitest";
import { NeutralChannelState } from "./channel-neutral-state";
import type { Stage3dNeutralMotion } from "./stage3d-motion-assets";
import { Stage3dNeutral } from "./stage3d-neutral";

const gesture: Stage3dNeutralMotion = {
  version: 1, id: "chin-dip", kind: "temporary", durationMs: 400, weight: 1, cooldownMs: 0,
  description: "Nod", entry: {}, tracks: []
};
const game = { op: "set", generation: 9,
  context: { attention: "game", focus: "normal", participation: "neither" } } as const;

it.each([false, true])("matches gesture feedback to the selected context with intervening frame = %s", sample => {
  for (const change of ["repeat", "speaker", "speaker-and-back"] as const) {
    const channel = new NeutralChannelState();
    const send = vi.fn();
    const player = new Stage3dNeutral([{ ...gesture, kind: "sustained", id: "cinema-rest" }, gesture], channel, () => 0);
    channel.apply(1, game, send);
    player.sample(0);
    const selected = player.sample(8000);
    const started = { owner: 1, generation: 9, selectionSeq: 2, gestureId: gesture.id };
    expect(selected).toEqual({ ...started, poseId: "cinema-rest" });
    if (change !== "repeat") {
      channel.apply(1, { ...game, context: { ...game.context, participation: "speaking" } }, send);
    }
    if (change !== "speaker") channel.apply(1, game, send);
    if (sample) expect(player.sample(8016)).toEqual(selected);
    player.started(started);
    player.started(started);
    expect(send).toHaveBeenCalledTimes(change === "repeat" ? 1 : 0);
    if (change === "repeat") expect(send).toHaveBeenCalledWith({
      v: 1, kind: "neutral.gesture", payload: { generation: 9, context: game.context, gestureId: gesture.id }
    });
  }
});
