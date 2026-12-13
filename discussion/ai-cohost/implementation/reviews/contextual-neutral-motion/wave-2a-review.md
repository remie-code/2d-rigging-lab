# Wave 2A　自律 Player の独立レビュー

**第1巡で合格。修正が必要な差分はない。** [合意](../../../architecture/contextual-neutral-motion.md)・[比較試作](../../../experiments/neutral-continuity.md)・[計画](../../orchestration/contextual-neutral-motion-wave-plan.md)・[1A](../../waves/contextual-neutral-motion/wave-1a-completion.md)・[1B](../../waves/contextual-neutral-motion/wave-1b-completion.md)を基準とした。実装を担当した Gnome と別の Review-Sylph が実装、変更差分、試験、実行結果を確認し、判定を受けて Orch-Sylph が記録した。[完了記録と再現手順](../../waves/contextual-neutral-motion/wave-2a-completion.md)

## 確認した範囲

| 対象 | 判定の根拠 |
|---|---|
| 単独起動・役割分離 | [起動処理](../../../../../apps/runtime-player/src/main/runtime-player-main.ts)が自律 Player の実効スロットから起動時に一度読み込む。[自律入力](../../../../../apps/runtime-player/src/main/role-composition/input-subsystem.ts)はサーバーを開く前から一フレームに一度選択し、モデルの再ロードと解除で再生層と選択履歴を消す。トラッキング側には OverlayStore がない。 |
| 状態の所有と解除 | サーバーと選択側が同じ `NeutralChannelState` を使う。接続の交代、場の世代更新、明示解除、切断では以前の姿勢の全軸を解放し、古い通知先へ報告しない。 |
| 発話演技との共存 | [OverlayStore](../../../../../apps/runtime-player/src/main/control-channel/control-channel-overlay-store.ts)が同一の再生状態を使う。割り込みの記録は受理した `play` に限る。発話演技と保持を優先し、終了・取消後は最新状態を使う。途中で止まった持続姿勢、静止中の姿勢、一時動作からの復帰を区別できる。 |
| 候補と休止 | [選択処理](../../../../../apps/runtime-player/src/main/control-channel/autonomous-neutral-motion.ts)はモデル・口の割当、三軸の適合条件と重み、休止と直前の一時動作を考慮する。仕草の開始時に選択に使った状態から通知と記録を行う。 |

## 試験と判定

[選択試験](../../../../../apps/runtime-player/src/main/control-channel/autonomous-neutral-motion.test.ts)と[実配線試験](../../../../../apps/runtime-player/src/main/role-composition/autonomous-neutral-integration.test.ts)が 1B の試験定義を使用する。単独と接続中の仕草、WebSocket での実際の受信と報告、診断ログ、モデルと Stage の同期、口の割当変更、瞬きと生理動作を確認した。

独立再実行は22ファイル316件と、既存の履歴保存で `EPERM` が出たため通常環境の一時プロファイルで実行した3ファイル27件、合計25ファイル343件が合格した。Player 型検査、既存資産読み込みモジュールの Node 直接読み込み、追跡対象の差分検査も合格した。実装担当の初回報告は339件。1A の終端補正後に両担当が自律選択15件、実配線3件、演技の連続性19件を再確認した。

初期待ち0.45〜1.2秒、姿勢の見直し45〜90秒、一時動作の抽選間隔8〜16秒、抽選確率65%、同一の一時動作に最低30秒の休止、集中時の間隔1.7倍は初期値として妥当。姿勢交代時に新しい姿勢で省略した軸も解放する点は、再生処理を直接呼び出す場合との違いとして制作担当に共有した。2C からは制作手順に注記し、交代時の解放の有無で6本分の描画入力6,640件がバイト単位で一致したとの報告を受けた。

## 後続の観察点

長く目標を指定した視線軸では、生理的な目の動きが見えなくなる。実モデルでの凝視の自然さは 3B の映像で判定する。既存52本の実モデル条件での確認、長時間の統合運転と本人による実配信・VC 確認はこのレビューの範囲外。
