/** 会話モデル側で明示的に中断された turn。途中の本文やエラー詳細は外へ出さない。 */
export class TurnInterruptedError extends Error {
  constructor() {
    super("Conversation turn interrupted.");
  }
}
