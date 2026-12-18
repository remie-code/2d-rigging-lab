import type { RuntimePlayerMappingSlotId } from "../../preload/model-mapping-bridge-contract";

export type SemanticSlotSourceKind =
  | "head-centered"
  | "gaze-centered"
  | "blink-left"
  | "blink-right"
  | "mouth-open"
  | "mouth-smile"
  | "mouth-vowel"
  | "body-x"
  | "body-y"
  | "body-z";

/** Channel validation and body mapping share the same signal domains.
 * Target aliases, smoothing and parameter ranges belong to the model. */
export const semanticSlotSources: Readonly<Record<RuntimePlayerMappingSlotId, SemanticSlotSourceKind>> = {
  "head-horizontal": "head-centered",
  "head-vertical": "head-centered",
  "head-tilt": "head-centered",
  "eye-blink-left": "blink-left",
  "eye-blink-right": "blink-right",
  "eye-smile": "mouth-smile",
  "gaze-horizontal": "gaze-centered",
  "gaze-vertical": "gaze-centered",
  "mouth-open": "mouth-open",
  "mouth-smile": "mouth-smile",
  "mouth-vowel-a": "mouth-vowel",
  "mouth-vowel-i": "mouth-vowel",
  "mouth-vowel-u": "mouth-vowel",
  "mouth-vowel-e": "mouth-vowel",
  "mouth-vowel-o": "mouth-vowel",
  "body-x": "body-x",
  "body-y": "body-y",
  "body-z": "body-z"
};
