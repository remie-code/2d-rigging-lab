# Wave 3A　統合検証の独立レビュー

**第2巡で合格。** [合意](../../../architecture/contextual-neutral-motion.md)・[比較試作](../../../experiments/neutral-continuity.md)・[計画](../../orchestration/contextual-neutral-motion-wave-plan.md)・[先行 Wave と今回の完了記録](../../waves/contextual-neutral-motion/wave-3a-completion.md)に基づく。実装と別の Review-Sylph 2名が場・長時間と配布・回帰を分担し、Orch-Sylph が結果を記録した。

## 場と長時間の試験

第1巡では、視線を同じ位置に保っている区間の末尾と次の姿勢の開始が重なると、次の姿勢名で記録していた。たとえば18,700〜89,450 ms の視線（−0.09、−0.22）は `screen-read` が保持していたが、末尾で始まった `quiet-rest` の名が残った。40区間中5件でこの誤りを再現し、計測処理の修正を求めた。姿勢の再生と視線の値への影響はなかった。

第2巡では[長時間試験](../../../../../apps/runtime-player/src/main/role-composition/contextual-neutral-endurance.test.ts)が保持の開始時に姿勢 ID を保存し、実際の開始履歴と照合する。独立に[40区間の開始履歴](../../../../../tmp/contextual-neutral-motion/wave-3a/endurance/endurance.json)と該当する姿勢の視線の終端キー80軸を照合して、全件が一致した。最長は瞬きを挟む `unwind` の106.900秒、開眼が続く区間に限ると7.983秒。映像での印象は3Bに伝えた。

- 配布 JSON から独立に抽出した52クリップ・全63組が[測定記録](../../../../../tmp/contextual-neutral-motion/wave-3a/endurance/catalog.json)と一致した。連続中断は全63組と同一の驚き80回。最後の20回は中断点の7軸の幅がすべて0。158分568,800フレームの実測は持続116回・一時341回。一時動作は330回で Stage が戻り、11回は解放中に次の姿勢へ移った。同一の一時動作の連続は0回だった。
- [場の往復](../../../../../apps/runtime-player/src/main/role-composition/contextual-neutral-venue.test.ts)は、配信と Discord の開閉、自発 OFF、KILL、遅着や失敗、再接続、身体なしと旧構成相当、発話中の表情と口を確認した。第2巡ではコメント判定の外部応答を差し替えて製品の選別を通し、試験用モデルに加え r844 でも実施した。Player の診断、Soul の通知と SSE の仕草開始が一致した。
- [独立の比較実験](../../../../../tmp/contextual-neutral-motion/wave-3a/integration-review/)では元の記録を保つために測定用ファイルを別の場所へ複製した。状態の受理応答を止めても発話ストリーム3要求が通った。再接続時に成立した接続は新旧構成とも1本、600 msの口開度0.56・笑い0.97048が一致した。身体ありで Player 自体が停止している場合には、両方とも[発話開始要求](../../../../../apps/soul/agent/src/voice/speech-streamer.mjs#L480)を満たせず再生できなかった。

独立再試験は、通常条件で場9件・演技2件・既存3件が合格し、実モデル限定1件は省略。r844 で同じ範囲の全15件が合格。追加の隔離実験は両条件で各5件、Soul は14件、Player 型検査、両ドライバーの構文検査、境界検査1,845ファイルも合格した。[場の手順](../../../../../tmp/contextual-neutral-motion/wave-3a/venue/README.md)・[長時間の手順](../../../../../tmp/contextual-neutral-motion/wave-3a/endurance/README.md)

## 配布と既存回帰

こちらは第1巡で合格した。[隔離した配布候補](../../../../../tmp/contextual-neutral-motion/wave-3a/distribution/README.md)のビルド入力426件を照合し、現行との差は試験関係の5件だけだった。portable から内蔵のアーカイブを独立に展開して、通常版77ファイル計409,921,556バイトとの SHA-256 一致を確認した。ASAR 内5,336ファイルのうちビルド出力13件がすべて一致し、外部モーションの JSON は入っていなかった。

両版の14起動と診断ログで、未配置・追加・重みの切り替え・復元・削除の結果、起動中に変更した場合の再起動後の反映、別スロットでの配布19件を照合した。トラッキング役で Channel と生理動作が無効であること、[模擬入力240件](../../../../../tmp/contextual-neutral-motion/wave-3a/distribution/replay-Z7N20Z/report.json)で、19件の有無によらずモデル18軸と Stage が全件一致することを確認した。レビュー担当は GUI や実機の再起動を行っていない。

[既存試験の採用ログ](../../../../../tmp/contextual-neutral-motion/wave-3a/regression/RESULTS.md)から Player 164ファイル1,153件、Soul Agent 191ファイル2,821件の合格を再集計した。途中で発生した接続失敗とロール設定移行の不安定性は完了記録に残した。[独立再試験](../../../../../tmp/contextual-neutral-motion/wave-3a/distribution-review/suite-hr12Dn/review.log)は初回に読取制限で試験用コピー4件が失敗したため、書込先を隔離したまま読取条件を変更し、トラッキング76件、参照ドライバー9件、Channel サーバー11件、外部定義5件の計101件が合格。これらは既存件数に含まれる。

外部依存と記憶を隔離した模擬の場、制御した時計と乱数、通常・実モデルの入力定義を使い分ける検証方法は妥当。未対応の相手と、身体ありで発話開始要求を受け取れる相手がいない場合の違いも確認できた。修正必須の指摘は残っていない。実時間の負荷、実 API の応答内容、実配信・実 VC は範囲外。

## 全 Wave 合格後の配布確認

追加の独立レビューは合格。Review-Sylph が [配布後の記録](../../../../../tmp/contextual-neutral-motion/wave-3a/deployment/installed.json)と実物を照合した。実物から SHA-256 を再計算し、通常版77ファイルと portable が検証済み候補にすべて一致した。旧版との差は通常版の実行ファイルと `resources/app.asar`、portable の3点。ビルド情報2件は保持されている。自律スロットの `neutral-motions` 直下は19件、計32,940バイトで、配布元と両版の試験時のハッシュが一致し、余分なファイルやリンクはなかった。

[旧版の控え](../../../../../tmp/contextual-neutral-motion/wave-3a/deployment/backup/)全78件を過去の配布記録と照合した。取り替えた旧3点の実物、[隔離コピーでの復元](../../../../../tmp/contextual-neutral-motion/wave-3a/deployment/rehearsed.json)後の78件も一致。[復元手順](../../../../../tmp/contextual-neutral-motion/wave-3a/deployment/README.md)は退避物と照合時に参照する証跡を必要とし、反映後に作品などを変更している場合は照合で止まる。対象外の設定や記憶は、交換手順の書込先に含まれないことを確認した。対象外ファイルの内容の比較、実運用の起動・復元は行っていない。
