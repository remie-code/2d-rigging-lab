# 通常の本人 Spout2 の受信確認

Windows x64、Node 24、VS C++ x64。対象は `RiggingLab-Stage-tracking-default` の 1080×1280、DXGI 28 だけ。通常 Player の起動・モデル切替・終了は別担当。試験時は本人の入力未接続、静止表示とする。配信や録画は開始しない。

## CPU での準備

リポジトリ直下で受信機をビルドし、生成先の UUID と実行ファイルの SHA-256 を記録する。

```powershell
& .\experiments\player-stage-phase4\verify\spout\build.ps1
node --test experiments/player-stage-phase4/verify/spout/run.test.mjs
```

ビルドには静的 CRT と Windows の D3D11 を使い、`apps/runtime-player/local/Phase4/verify/<UUID>/build/` に出力する。ビルド時の `--test` は CPU のみで、行末・上下順・非乗算色とヘッダーを照合する。

## 本人の受信と前後の原画

- Wave 3 は本人の通常2Dが静止してから `node experiments/player-stage-phase4/verify/spout/run.mjs --once $buildId $sha`。原寸で2枚を約600ms離して保存し、同一接続・同一画素を確認する。
- Wave 4 は `--once` を `--watch` に替え、受信機の起動時に表示された新規 UUID を [OBS 側](../obs/)に渡す。標準入力に各コマンドを1行ずつ送り、ラベル付きの応答を待つ。本人の表示が落ち着いてから `2d`、OBS 照合後に `2d-after`。3D への切替後は `3d` と `3d-after`、2D に戻したら `return` と `return-after`。最後に `quit`。試験中止時も `quit` で終了できる。未完の試行は失敗となる。
- 出力は `verify/<実行UUID>/spout/<ラベル>.rgba`、`summary.jsonl`、`polls.jsonl`。画像は左上起点、1行4320バイト、RGBA 順、送信元のストレートαのまま。全透明画素の黒、部分透明、不透明、部分透明でRGBの最大値がαを超える画素、各辺からの余白を確認する。余白0の辺は画像の範囲に達しており、見切れの意図は目視で判定する。OBS 照合前後の一致と、2D 復帰時に初回2Dに一致することを別に確認する。

## 受信の方法と限界

Spout SDK の名簿、アクティブ選択、フレームカウンターにはアクセスしない。送信名の既存の共有メモリを `OpenFileMappingA(FILE_MAP_READ)` で開き、Spout 2.007.017 の `SharedTextureInfo` 先頭16バイトだけを読み、すぐに閉じる。既存の `_mutex` と `_SpoutAccessMutex` を開き、テクスチャのロック中に同じ共有ハンドルと D3D11 の寸法・形式を確かめてからコピーする。画像の保存はロック解放後。送信側の設定や名簿の掃除、削除、補修は行わない。

通常は約8msの待ちを挟んで24行のαを標本抽出し、明示的な取得時だけ全行を保存する。状態は 0 が共有メモリ不在、1 が取得保留、2 が標本内全透明、3 が可視画素あり。保留から不在は推測しない。時刻は QPC。旧接続で最後に可視画素を取得してから次の接続で最初に取得するまでと、実際に不在を観測してから次の可視画素までの時間を記録する。切替時刻の精度は取得間隔に依存する。標本内の空白と全画素の空白は区別する。GPU と送受信側の同期負荷があるため、独立受信だけから OBS の描画性能や画面上の最終表示は判断できない。
