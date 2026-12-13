// @ts-check

/** @typedef {{ isCurrent: () => boolean; frameCount: number; instructionSuffix: string;
 *   onDispatch: (included: boolean) => void }} VisionInputGuard */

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
