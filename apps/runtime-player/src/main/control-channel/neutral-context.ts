export const neutralAttentionValues = ["game", "partner", "viewers", "none"] as const;
export const neutralFocusValues = ["focused", "normal", "relaxed"] as const;
export const neutralParticipationValues = ["listening", "speaking", "neither"] as const;

/** Independent hints for the autonomous player, including during silence. */
export type NeutralContext = {
  readonly attention: (typeof neutralAttentionValues)[number];
  readonly focus: (typeof neutralFocusValues)[number];
  readonly participation: (typeof neutralParticipationValues)[number];
};
