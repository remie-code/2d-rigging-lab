// @ts-check
/** 会話で特別扱いするのは、思い出しと資料調査の頼みごとだけ。 */
export const RECALL_WORD = "recall";
export const LOCAL_TASK_WORD = "local_task";
export const CONTROL_TAG_WORDS = Object.freeze([RECALL_WORD, LOCAL_TASK_WORD]);

/**
 * 依頼内の「3>2」「気温 > 30」「a<b」のような比較を保護する。
 * 単独の英字か数値を右辺とみなし、山括弧の中の単語を比較にしない。
 * @param {string} input @param {number} at @param {number} from @param {boolean} final
 */
function comparisonAt(input, at, from, final) {
  const left = input.slice(from, at);
  if (!/(?:[a-zA-Z0-9]|[\p{L}\p{N}][ \t]+)$/u.test(left)) return false;
  const right = input.slice(at + 1);
  if (!final && /^[ \t]*=?[ \t]*[a-zA-Z+-]?$/.test(right)) return "pending";
  return /^[ \t]*=?[ \t]*(?:[+-]?\d|[a-zA-Z](?![\w-]))/.test(right);
}

/**
 * 語が確定したら、引数が壊れていても声には出さない（別の単語 recall-x 等は本文）。
 * valid の end は閉じの位置、unclosed の end は本文の再開位置。
 * @param {string} input @param {number} start @param {boolean} [final]
 * @returns {null | { kind: "incomplete"; word: string } | { kind: "unclosed" | "valid"; end: number; word: string }}
 */
export function scanControlTag(input, start, final = true) {
  if (input[start] !== "<") return null;
  const begin = start + 1;
  for (const word of CONTROL_TAG_WORDS) {
    if (!input.startsWith(word, begin)) {
      if (!final && word.startsWith(input.slice(begin))) return { kind: "incomplete", word };
      continue;
    }
    const from = begin + word.length;
    if (/[\w-]/.test(input[from] ?? "")) return null;
    /** @param {number} end */
    const close = (end) => /\s/.test(input[from])
      ? { kind: /** @type {const} */ ("valid"), end, word }
      : { kind: /** @type {const} */ ("unclosed"), end: end + 1, word };

    // 比較に見える最初の > だけを保留する。後続の比較を閉じに借りず、
    // 別の閉じがない場合や「<recall A>3>2>1」のように曖昧な場合は最初の > で閉じる。
    let candidate = -1;
    for (let i = from; i < input.length; i += 1) {
      const ch = input[i];
      if (ch === "\n" || ch === "\r") return candidate >= 0 ? close(candidate) : { kind: "unclosed", end: i, word };
      if (ch !== "<" && ch !== ">") continue;
      const comparison = comparisonAt(input, i, from, final);
      if (comparison === "pending") return { kind: "incomplete", word };
      if (ch === "<") {
        // 「A> 3 <a>」の 3 は保留中の > の右辺。続く < の左辺には使わない。
        // 「x>0 かつ y<1」の y のように別の項が始まった場合だけ比較を続ける。
        const left = input.slice(candidate >= 0 ? candidate + 1 : from, i).trimStart();
        if (candidate >= 0 && !/\S\s+\S/.test(left)) return close(candidate);
        // 「本命A<a>」の末尾の A など、語の一部を独立した変数とみなさない。
        const operand = /(?:^|\s)(?:[A-Za-z]|[+-]?\d+(?:\.\d+)?)$/.test(left.trimEnd());
        const spaced = /[ \t]$/.test(left) && /[ \t]/.test(input[i + 1]);
        if (comparison && (operand || spaced)) continue;
        return candidate >= 0 ? close(candidate) : { kind: "unclosed", end: i, word };
      }
      if (!comparison) return close(i);
      if (candidate >= 0) return close(candidate);
      candidate = i;
    }
    if (!final) return { kind: "incomplete", word };
    return candidate >= 0 ? close(candidate) : { kind: "unclosed", end: input.length, word };
  }
  return null;
}

/** @param {string} raw */
export function normalizeRecallRequest(raw) {
  return raw.replace(/\s+/g, " ").trim();
}
