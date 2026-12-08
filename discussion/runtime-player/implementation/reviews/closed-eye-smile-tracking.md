# Tracking Player の閉眼スマイルレビュー

ソース・配布物・実機確認は合格。普段の Runtime Export r2242 と保存済みの割当を使うと、口角の校正済み入力で目元が変化し、入力を戻すと元の表情へ復帰する。[実装計画](../orchestration/closed-eye-smile-tracking-plan.md)・[造形と母音実測](../../research/closed-eye-smile-tracking.md)

## 入力と既存設定

| 確認項目 | 結果 |
|---|---|
| r2242 と tracking-default の復元 | 実モデルを Runtime Export ローダーで読み、普段の保存ファイルから16枠を警告なしで復元した。16枠すべての保存設定と母音リップシンク設定が一致し、Eye smile に Shared Laughter、Body Y に Body Angle Y が自動割当された。 |
| 校正と復帰 | 実際の入力プロファイルの笑顔校正は 0〜0.52。左右の口角に 0 → 0.26 → 0.52 → 0.26 → 0 を与えると、Shared Laughter は 0 → 0.5 → 1 → 0.5 → 0。 |
| 母音の平均入力 | Shared Laughter は無表情 6.91%、あ 0.84%、い 23.68%、う 0.43%、え 9.53%、お 0%。 |
| 従来出力との併用 | 配布スモークは瞬き入力と口パク・口角・Body Yの同時出力を確認した。両目の開き 0、口の開き 約0.519、口角 0.5、Body Y 約−10。 |
| 対象のないモデル | テストの対象なしモデルでは Eye smile が割当なし・無効になり、Shared Laughter を出力しなかった。口角の保存強度、瞬き、口パク、Body Yの出力を確認した。 |
| Control Channel | `intent.set` と `intent.envelope` の公開スキーマに `eye-smile` を追加。校正された口角と同じ入力種別を使い、正規化値の範囲は 0〜1。 |

Review-Sylph が独立レビューで再実行したライブマッピング、プロファイル、公開契約の13ファイル114テストと型検査は合格した。追加のローカル実行ではループバック接続が `EACCES` となり、接続を使う13件が失敗した。Gnome の権限付き実行では Player 全158ファイル1089テストが合格した。Orch-Sylph は型検査、ビルド、パッケージ作成を完了した。[閉眼スマイルテスト](../../../../apps/runtime-player/src/main/live-mapping/closed-eye-smile.test.ts)・[契約同期テスト](../../../../apps/runtime-player/src/main/control-channel/contract/channel-protocol-contract.test.ts)

## 配布物の照合

- 普段の Runtime Player.exe の SHA-256 は `886C6242E8CFF4CCDC9752118A6F956CD3755DFE6510BA631EEA6600EB38A49C`、同梱 `resources/app.asar` は `F212FCB5F5AE46E757B37A6662C00B47F1C1EF6F344F21010F22A02EC015DF27`。Review-Sylph が両方のハッシュを取り直し、ASAR 内の `out` 全13ファイルがビルド成果物とバイト単位で一致することを確認した。[Runtime Player.exe](../../../../apps/runtime-player/dist/win-unpacked/Runtime%20Player.exe)
- Orch-Sylph は Gnome が作成したハーネスを使い、普段の配布 exe を一時ユーザー領域で起動して普段のモデル、割当、入力校正で UDP を送信した。Player の出力を r2242 のモデル評価に渡すと、0.5 で開眼側のまつ毛の頂点が動き、1 で開眼側・閉眼側の不透明度が `[1, 1, 0, 0]` から `[0, 0, 1, 1]` に切り替わった。0 では不透明度が初期値に戻った。

## 利用者確認

2026年12月9日、本人が実機で確認した。普通に話すときの「い」では目元の変化はほとんど気にならず、少し笑うと狙いどおりにっこり閉じ目になった。本人は現在の反応を採用した。
