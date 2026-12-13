# ニュートラルモーションと演技の連続性　3 Wave

2026-12-13 起動承認。master bf66da97 から codex/contextual-neutral-motion。[合意と初期案](../../architecture/contextual-neutral-motion.md)・[試作の判断](../../experiments/neutral-continuity.md)を全担当の基準とする。

## 運営

通常オーケストレーション。Undine が担当境界、各 Wave の合格、最終本人確認を管理する。各担当は .agents/skills/implementation-orchestration/SKILL.md に従う。全員 gpt-6.3-astra。本人が評価した試作と同じ high を制作の基本とし、広範な見落としや長時間の違和感を探す工程を厚くする。思考量による品質向上の実測はない。無理に修正点を作らない。max 以上は初期配分から外す。

| 担当 | Orch-Sylph | Gnome | Review-Sylph |
|---|---|---|---|
| 1A 身体表現基盤 | xhigh | high | xhigh |
| 1B 状態・共通仕様 | high | high | high |
| 2A 自律動作 | xhigh | high | xhigh |
| 2B 文脈判定・Cockpit | high | high | high |
| 2C モーション制作 | high | high | high |
| 3A 統合検証 | xhigh | xhigh | xhigh |
| 3B 表現品質 | high | high | xhigh |

Wave 内で並列。各担当で実装・テストと独立レビューを別コンテキストに委譲し、最大5巡。合意の変更が要るときは報告。各担当の完了とレビュー合格を待ち、次へ進む。記録はこのファイルから見て ../waves/contextual-neutral-motion/wave-1a-completion.md と ../reviews/contextual-neutral-motion/wave-1a-review.md の 1a を各番号に替える。変更範囲・次の担当が使う仕様・試験結果・裁量・未確認点・映像の場所を記す。計画と入口地図は Undine が管理。

実運用の場・設定・記憶・認証・モデル本体・既存の debug.log は変更しない。隔離プロファイル、検証用ロールと模擬入力を使い、実配信・実VCでの確認は最後に本人が行う。大きな映像や一時ファイルは tmp 以下、再現手順と根拠を記録する。既存試作を上書きしない。既存テストの弱体化や巨大ファイルへの積み増しは避ける。未承認の Git 操作や無関係な変更はしない。

## Wave 1　表現とデータの基盤

- **1A** 自律 Player の演技再生・姿勢の引き継ぎを担当。現在姿勢と動き、目標への到達と相対変位、途中割り込み、余韻、固定値や触れない軸、瞬き・視線・口・Stage、解除と再初期化を扱う。次 Wave が使える再生口を残す。試作と同じ笑いの後の3姿勢、そこから微笑み・驚き・待機、移動中の割り込みを製品再生コードと実モデルで描画する。基盤に入力する姿勢・待機データは試験用でもよい。出力の後加工で製品の動きを代替しない。独立レビューで必ず映像を確認。
- **1B** 共通の状態と Channel 両端の通信仕様、仕草の外部定義・読み込み・検証・配布経路を担当。状態の通知と解除、古い接続や未対応相手、実際に起きた仕草の観測を扱う。重み、持続か一時か、休止や適合条件を表現できること。1A の既存再生コードに依存せず単独試験。制御の意味とデータの例を残す。実際の自律選択・場の運転・初期作品は Wave 2。共通ファイルの編集は事前調整し、再生側と定義側の受け渡しを Wave 終了時に照合。

## Wave 2　独立した三つの担当

- **2A** Player の自律ループと接続。姿勢、状態受信、局所的な仕草選択、繰り返し抑制、自然な静止、割り込みと復帰、接続消失、単独起動、モデル切替、ログ用の観測。1B の試験データで独立検証。トラッキングには適用しない。
- **2B** Soul・Cockpit。文脈判定、機械的な参加状態、無言時を含む状態連携、ヘッダーとログ。配信・Discord、自発 OFF、KILL、場の世代と再接続、身体なし、遅延・失敗を含む。既存の耳や発話状態・警告を保ち、表示位置を実ブラウザで確認。余計な再判定やキャッシュへの影響を確認し、音声経路を待たせない。相手は契約に沿った模擬 Player で検証できる。
- **2C** 外部資産と制作手順。1A の再生処理と 1B の形式で制作・描画。ゲームへの集中、相方への傾聴、会話、待機、緊張の緩み、感情の余韻に対応し、一時的な目配せや少し見上げて戻る動き、背筋・重心や座り直し、軽い前傾、顎や首の動き、長めの瞬きや息を抜く動きを検討。既存素材を活用し、数で評価しない。目標と相対変位、重み、追加と確認方法を記録。レビューは映像を見る。選択ロジックを変更しない。

## Wave 3　統合と仕上げ

- **3A** 独立した横断検証。実配線と模擬の場で配信・Discordの開始から終了、単独、身体なし、自発 OFF、失敗・再接続、既存52本、長時間の蓄積・繰り返し・中断・表情と口パク・トラッキングへの非干渉を試験する。既存配布と再起動での外部追加を確認する。技術的な問題は担当に戻し、最終版で再検証。
- **3B** 実モデルと製品経路で数分間の連続映像を作り、本人が見比べられる映像を用意。黙読、ボス戦、相方の長話、ロード、雑談と連続した演技を含む。間・繰り返し・余韻・突然の復帰や移動量を評価。仕草を減らす判断も許す。資産と重みの仕上げを所有し、基盤に関わる問題は担当へ。独立レビューも動画を確認し、調整後は影響範囲を再試験。

## 進行

本人確認は最後に一度。実際に配信や VC で同じ時間を過ごしていると感じるかを確認する。

- Wave 1 合格。1A は正面への向き直りと割り込み時のまぶた等を修正し、第2巡で合格。実モデル映像5本を確認。1B は送受信と外部定義の試験・再生入力の照合を完了。 [完了1A](../waves/contextual-neutral-motion/wave-1a-completion.md)・[レビュー](../reviews/contextual-neutral-motion/wave-1a-review.md)、[完了1B](../waves/contextual-neutral-motion/wave-1b-completion.md)・[レビュー](../reviews/contextual-neutral-motion/wave-1b-review.md)
- Wave 2 合格。2A・2C は第1巡、2B は警告表示の修正後に第2巡で合格。持続12件と一時7件を制作。2C で見つけた笑い終わりの開始角による段差を 1A へ戻し、第3巡で解消と再描画を確認。 [完了2A](../waves/contextual-neutral-motion/wave-2a-completion.md)・[レビュー](../reviews/contextual-neutral-motion/wave-2a-review.md)、[完了2B](../waves/contextual-neutral-motion/wave-2b-completion.md)・[レビュー](../reviews/contextual-neutral-motion/wave-2b-review.md)、[完了2C](../waves/contextual-neutral-motion/wave-2c-completion.md)・[レビュー](../reviews/contextual-neutral-motion/wave-2c-review.md)
- Wave 3 合格。3A は第2巡で実配線、全52本、158分相当と隔離配布を確認。参照ドライバーの任意機能の扱いは 1B 第2巡で修正。3B は第1巡で4分の自律映像と同じ笑いの比較を確認し、19件の重みを維持した。 [完了3A](../waves/contextual-neutral-motion/wave-3a-completion.md)・[レビュー](../reviews/contextual-neutral-motion/wave-3a-review.md)、[完了3B](../waves/contextual-neutral-motion/wave-3b-completion.md)・[レビュー](../reviews/contextual-neutral-motion/wave-3b-review.md)
- 3A で通常版・portable 版と自律既定スロットの新規19件の反映を照合した。

## 本人確認

2026-12-13 実機確認を経て受け入れ完了。本人から「私は満足したし、チャッピーも大満足だ」との報告を受けた。追加調整の要望はなかった。配信・VC 別の確認範囲、長い視線保持についての個別評価、実サービスの判定精度・負荷の測定結果は報告されていない。
