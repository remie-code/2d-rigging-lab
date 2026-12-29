# Wave 4 A　照合の開始・更新・停止の独立レビュー

**判定は合格。ループ 1 / 1。** [計画](../../orchestration/long-term-intuition-live-wave-plan.md)・[共通仕様](../../waves/long-term-intuition-live/wave-1-c.md)・[索引](../../waves/long-term-intuition-live/wave-2-a.md)・[発生制御](../../waves/long-term-intuition-live/wave-3-a.md)・[閾値比較](../../waves/long-term-intuition-live/wave-3-c.md)と[作業報告](../../waves/long-term-intuition-live/wave-4-a.md)を照らし合わせた。A の担当範囲に要修正の差分なし。

## 設計適合

- [実行管理](../../../../../apps/soul/agent/src/long-term-intuition/runtime.mjs)は開始時に同期で戻り、置き場とワーカーの準備が成功してから会話を購読する。準備中・更新中の新着発言を後で再生しない。平常時の監視は30秒間隔で、HEAD が変わらなければ再索引しない。変更時は同じワーカーで差分更新し、同じ場の発生間隔と慣れを維持する。
- 発生時に凍結したオブジェクトを弱参照の集合に登録する。[場の接続](../../../../../apps/soul/agent/src/cockpit/long-term-venue.mjs)から[受け取り](../../../../../apps/soul/agent/src/mind/long-term-thinking.mjs)まで同じオブジェクトを受け渡す。複製は無効。同期の `isActive` は所属・発行物・稼働条件を確認し、非同期の `isCurrent` はさらに版、原本と HEAD を確かめ、完了時にも有効性を確認する。確認に失敗した発行物は復活しない。
- 停止時に購読・監視・照合を解除し、更新開始時やワーカー故障時にも既発行の一節と処理中の旧結果を失効させる。準備済みで同じロール・置き場に直接交代する場合だけワーカーを再利用し、会話窓と発生履歴は新しくする。`close` 後は再開しない。
- [索引と起動設定](../../../../../apps/soul/agent/src/long-term-intuition/diary-index.mjs)は明示指定、環境変数、アプリ専用 JSON、既定値を項目別に参照する。専用 JSON は Python とモデルのローカル絶対パスだけを許可し、引数は固定。設定の読込失敗は定型の診断に収まり、再試行で読み直す。`git check-ignore` で専用 JSON が除外対象と確認した。実機設定は作成・変更していない。

## 試験適合と結果

[実行管理](../../../../../apps/soul/agent/src/long-term-intuition/runtime.test.mjs)、[索引・設定](../../../../../apps/soul/agent/src/long-term-intuition/diary-index.test.mjs)、[照合](../../../../../apps/soul/agent/src/long-term-intuition/matcher.test.mjs)、[会話観測](../../../../../apps/soul/agent/src/mind/long-term-conversation.test.mjs)を作業報告の Node コマンドで再実行した。順に6件、5件、9件、6件の計26件合格。任意の実機1件を除外した。設定試験では子シェルの環境変数から2項目を外した状態でも失敗・復旧を確認した。

別途、実バッファと模擬時計・模擬索引を使い、既定の閾値0.90、29,999 ms で監視0回、30,000 ms で監視1回を確認した。日記更新前に始まり更新完了後に返った一節の通知は0件。更新後の新たな発生も非同期の故障通知で失効した。初回再試行は5秒後で、終了後に時計を5分進めても再起動しなかった。

既存の仮想環境で `-B -W error -m unittest discover -s src/long-term-intuition -p 'test_*.py'` を独立に実行し、Python 14件が合格した。[ワーカー](../../../../../apps/soul/agent/src/long-term-intuition/ruri_worker.py)は別スレッドで標準入力の終了を検出し、各推論バッチの先頭で停止を確認する。[模擬試験](../../../../../apps/soul/agent/src/long-term-intuition/test_diary_index.py)は入力終了後にトークナイザーを呼ぶ前に終了することを確かめている。

## 裁量と残件

比較試験に0.6を明示し、製品の初期設定0.90と分離している。故障時は5秒から最大300秒まで再試行の間隔を延ばす。同期確認だけでは未検出のファイル変更を判別できないため、配送前の非同期確認を維持する。

実機負荷試験は再実行していない。実際の長時間処理中の停止、通常起動時の専用設定の反映、配信・ゲームとの競合は後続で確認する。
