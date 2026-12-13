# Wave 1B　共通状態・Channel・外部仕草定義の独立レビュー

判定は第1巡で初回合格、3A の差し戻し後に第2巡で再合格。実装を担当した2名とは別の Review-Sylph が対象差分、未追跡の新規ファイル、試験、[合意](../../../architecture/contextual-neutral-motion.md)と[計画](../../orchestration/contextual-neutral-motion-wave-plan.md)を照合した。Orch-Sylph が結果を記録した。[次担当への引き継ぎと再現手順](../../waves/contextual-neutral-motion/wave-1b-completion.md)。

## 設計と試験の適合

- [通信仕様](../../../../../apps/runtime-player/src/main/control-channel/contract/channel-neutral.md)と JSON スキーマ、通信例を両端の実装と照合した。無言でも三軸を通知できる。解除、古い場や接続、対応しない相手、接続前、応答がない場合の意味が一致した。状態の受理と実際の仕草開始は別の観測として扱われる。
- [実際の WebSocket を使う試験](../../../../../apps/runtime-player/src/main/control-channel/channel-neutral.test.ts)では Player と別プロセスの Soul を接続し、所有者の交代、古い接続からの操作や切断、再接続、未対応を確認した。[Soul 側の試験](../../../../../apps/soul/agent/src/channel/neutral-channel.test.mjs)では応答の遅延や拒否が共用の発話接続に及ぼす影響を確認した。
- [資産の試験](../../../../../apps/runtime-player/src/main/control-channel/neutral-motion-assets.test.ts)と試験用 JSON 2 件で、持続・一時、目標と相対変位、重み、休止、条件・倍率、破損や重複の隔離を確認した。資産の型は [1A の再生入力](../../../../../apps/runtime-player/src/main/control-channel/motion-transition.ts) と構造が一致し、読み込みや検証は再生実装に依存しない。
- 配布は発話演技と同様に、各プロファイルへ配置した外部 JSON を再起動で反映する。試験データと配布作品は分離した。

## 独立実行の結果

| 対象 | 結果 | 内訳 |
|---|---|---|
| Player | 15 ファイル、180 / 180 | 通信・契約 122、資産 31、Stage 26、既存発話統合 1 |
| Soul | 60 / 60 | 通信 33、既存演技 9、Cockpit 関連抽出 18 |
| 静的検査 | 合格 | Player の `tsc --noEmit`、対象追跡ファイルの `git diff --check` |

既存の履歴保存試験2件はサンドボックスの `EPERM` を受けて通常環境の一時ディレクトリで確認した。1A が Stage の解放を修正した後、既存の発話統合も合格した。

## 裁量と残る確認

状態送信は接続済みの相手に限り、自動再送しない。場の世代は解除後に更新し、同一世代内での判定遅着の破棄は送信側が担う。修正必須の指摘はない。2A は自律 Player に限り対応を広告し、再生開始時に選択時の状態から仕草を通知する。2B は新しい接続に最新状態を送り直す。実配線、実際の配布と再起動、映像の評価はこの判定に含めていない。

## 第2巡　参照ドライバーの後方互換性

3A の差し戻しを受け、[契約例の読み込み](../../../../../apps/soul/reference-driver/reference-driver.mjs)と[持続駆動試験](../../../../../apps/runtime-player/src/main/control-channel/reference-driver-sustained-drive.test.ts)の修正を独立に確認した。任意の `intent.neutral` だけを必須判定から除外し、従来の5種類を一つずつ欠く相手には該当名を出力して終了コード 1 を返した。契約ファイルを読めない場合の3種類へのフォールバックは従来どおり。

対応・未対応の実接続で既存の駆動と再接続、11件の受理、RTT、フレームの進行、解除の判定を維持した。独立追試は3ファイル9件、Player 型検査、対象2ファイルの `git diff --check` が合格。修正必須の指摘はない。
