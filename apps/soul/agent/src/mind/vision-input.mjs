// @ts-check

/** @typedef {{ isCurrent: () => boolean; frameCount: number; instructionSuffix: string;
 *   onDispatch: (included: boolean, pendingAcceptance?: boolean) => void; requiresScreen?: boolean; ownsVenue?: () => boolean;
 *   beforePrepare?: () => void; prepareMemory?: (input: any) => any;
 *   onMemoryDispatched?: () => void; onMemoryAccepted?: () => void;
 *   onAccepted?: (jpegFrames: readonly Buffer[]) => void;
 *   refreshInstruction?: () => string }} VisionInputGuard */

export class StaleIntuitionError extends Error {}

/**
 * Last synchronous check before provider dispatch, after any startup, wait
 * for compaction, audio staging or retry. No image-only turn without an image.
 * @param {any} input @param {VisionInputGuard | undefined} guard
 */
export function prepareVisionInput(input, guard) {
  if (!guard) return { input, included: true };
  guard.beforePrepare?.();
  const replacement = guard.refreshInstruction?.();
  if (guard.ownsVenue?.() === false) throw new StaleIntuitionError();
  if (!guard.isCurrent()) {
    if (guard.requiresScreen) throw new StaleIntuitionError();
    const remaining = omitStaleScreen(input, guard);
    return { input: guard.prepareMemory ? guard.prepareMemory(remaining) : remaining, included: false };
  }
  if (replacement != null && replacement !== guard.instructionSuffix) {
    const first = typeof input === "string" ? { text: input } : input[guard.frameCount];
    if (!first?.text?.endsWith(guard.instructionSuffix)) throw new StaleIntuitionError();
    const text = first.text.slice(0, -guard.instructionSuffix.length) + replacement;
    if (typeof input === "string") input = text;
    else {
      input = input.slice();
      input[guard.frameCount] = { ...first, text };
    }
  }
  return { input: guard.prepareMemory ? guard.prepareMemory(input) : input, included: true };
}

/**
 * Screen frames precede the first text block. Discord material comes later and
 * stays in the turn even when the screen changes during provider preparation.
 * @param {any[]} input
 * @param {VisionInputGuard} guard
 */
export function omitStaleScreen(input, guard) {
  const remaining = input.slice(guard.frameCount);
  const first = remaining[0];
  if (first?.type === "text" && first.text.endsWith(guard.instructionSuffix)) {
    remaining[0] = { ...first, text: first.text.slice(0, -guard.instructionSuffix.length).trimEnd() || "画面を取得できませんでした。" };
  }
  return remaining;
}
