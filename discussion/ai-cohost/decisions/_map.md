# Decisions Map

> ai-cohost の子トピック群の親。OpenAI Decisions API 等の「有限の選択肢から確率付きで選ぶ」判定で、チャッピー(AI Tuber。GPT で動かすときの呼び名)の知覚・演出を決める取り組みの入口地図。

## 1. Scope

- 利用場面: ユーザーがゲーム配信し、チャッピーが隣でサポート役として、ユーザーの発言を聞きながら同じゲーム画面を見る(ユーザー説明 2026-10-12)。
- このディレクトリの子は「何を判定するか」ごとに分ける。外部 API の事実は共有の `research/` に置く。
- ElevenLabs 自体の評価(STT/TTS の差し替え)は [../elevenlabs/](../elevenlabs/_map.md) の領分。音声タグを「何にするか判定する」部分だけがここに入る。

## 2. Directory Map

- 発話のどこで仕草を選ぶかは[読み上げる一文からの演技判定](../concept/sentence-motion-decision.md)。2026-11-22に作業ブランチで文脈つきの毎文判定を実装・検証。配信者の実会話確認待ち。

| Path | Role | Status |
|---|---|---|
| [research/](research/) | Decisions API の公式事実・課金境界(子トピック共有)。知人のトークアバターの判定の組み立て方(6 つの型・答えの使い方 4 つ)と、先読みをいったん置く判断([research/talk-avatar-patterns-2026-10.md](research/talk-avatar-patterns-2026-10.md)) | Created |
| [gaze-target/](gaze-target/_map.md) | 画面のどこを見るか(視線注視先) | **一区切り(2026-10-12)**: 4x3 粒度で推定でき、発言で動かせる |
| [reaction-trigger/](reaction-trigger/_map.md) | 反応すべきか(チャッピーの感情が大きく動くか) | 合意済み・未着手 |
| `voice-direction/` | ElevenLabs の音声タグ選び | 未作成(必要になったら切る) |
| [speak-now/](speak-now/_map.md) | 会話から待機・相槌・応答・自発・画面を見るタイミングを選ぶ | 11/29、配信の36場面で判定文を比較し、全口数にD案を実装。Discordは従来の問いと5択を使う。[送信文面の検証](../implementation/reviews/stream-partner-interjections.md) |
| [comment-guard/](comment-guard/_map.md) | YouTube コメントを LLM に入れる前に悪意あるもの(乗っ取り・誹謗中傷・荒らし)を弾く | **Created(2026-10-16)**。テスト用コメント集で v1/v2 実施。4 択(具体化)+ 乗っ取り単独の predicate の併用で乗っ取り 8/8 |
| [comment-react/](comment-react/_map.md) | 判定を通ったコメントに、チャッピーが反応するかを判定する(speak-now のコメント版)。忙しい間のコメントは「見逃す / あとで拾う」の切り替え | **Created(2026-10-16)**。チャット履歴 27 件で実験、ほぼ全部に反応・性格の効きは小さい |

## 3. Shared Facts (要点のみ。詳細はリンク先)

- [research/openai-decisions-api.md](research/openai-decisions-api.md): `POST /v1/decisions`、`gpt-6-luna`、predicate / choice / score。入力のみ $0.10/1M。
- [research/backend-survey-2026-10.md](research/backend-survey-2026-10.md): 判定バックエンドの選び直し調査(判定特化 API・汎用 LLM・ローカル)。Decisions API 採用の前提(Codex クレジット流用)が崩れたため(2026-10-16)。
- 実測(gaze-target 01): 同一入力への答えは決定的。1回 ≈1,200 入力トークン(画像1枚)、遅延 300〜650ms(日本から)。

## 4. Shared Assets

- スクリプト: `apps/soul/agent/scripts/probe-decisions-gaze.mjs`(特区憲章により `apps/soul` 内)。
- キー: `apps/soul/agent/.env.decisions.local` の `OPENAI_DECISIONS_API_KEY`(gitignore)。API Platform 側に $5 入金済み・auto-reload なし(2026-10-12)。
- 画像・動画・生の結果: `tmp/gaze-target/` 等(gitignore)。リポジトリに入れない。
