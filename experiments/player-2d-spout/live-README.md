# 最終ビルドでの自律動作と出力計測

[Stage 隔離試験](README.md) の準備に加え、Wave 3 の確定記録 `experiments/player-stage-phase2/control/local/wave3-a-final-build.json` が必要。Windows で他の GPU 試験や配信と重ならない時間に、リポジトリ直下で実行する。

```powershell
node --test experiments/player-2d-spout/*.test.mjs
node experiments/player-2d-spout/live-run.mjs
```

上段は CPU 試験。下段はコピー元と試験用コピーの最終成果物 14 点を SHA-256 で照合し、専用プロファイルの Electron を起動する。起動から終了までの制限は 270 秒。実行先は `experiments/player-2d-spout/out/stage-XXXXXX/`。各実行のスロット名と送信名をランダムにし、隔離版の送受信機だけを使う。実 OBS は起動しない。UDP を無効化し、Control Channel は閉じたままにする。

Browser の既定は試験用のオフスクリーン描画、上限 60 fps。OS が非表示窓を縮小した場合は試験用 Chromium の画面サイズ指定で 1080 × 1920 に合わせる。各測定サンプルで WebGL の実寸を検査する。初回の非表示窓を再現するには `--hidden` を付ける。初回実機では背景抑制を無効にしても実寸 1080 × 993、rAF 間隔は約 1 秒だった。この条件では併用時の Browser 負荷を過小に見積もる。

1. コピーした r2242 を登録・選択し、製品の自律役の既定の動作を連続して使う。入力タイマーの設定は 1000/60 ms。各区間で同じモデル・設定・読み込みを維持する。各区間では異なる時刻の動作が生成されるため、同じポーズ列の再生とは条件が異なる。
2. プレビューを閉じてから非表示 Chromium を認証付き Browser Source に接続し、Browser のみ 30 秒。接続解除後に Browser を停止し、Spout2 のみ 60 秒。Spout2 を停止して送信名が見つからないことを確認し、両方停止した状態をさらに 1 秒記録する。Browser を再接続して同名の Spout2 を再開し、併用で 60 秒。各描画区間の先頭で 2.5 秒待つ。
3. Spout2 の各 60 秒の計測後に別の全画素受信機で 2 枚を読み取る。2 枚の間に 850 ms 待つ。両端の識別子が各画像内で一致し、同じ世代の書込に存在することを照合する。識別子を除く画素の変化を数える。マーカー付きのため白黒背景合成の検証には使わない。
4. 両出力を停止してから観測を終え、Control を閉じる。子の終了コードと同名送信の解放を確認する。

`stage.json` にビルドと隔離バイナリ、`live.json` に設定・切替と約 1 秒ごとの取得記録、`metrics-raw.json` に全書込と受信通知、`metrics-summary.json` に[区間別集計](metrics-README.md)、`live-report.json` に終了確認を含む比較を残す。最後のファイルがない場合は失敗・未完了の可能性がある。

入力 fps は値の連番差を生成時刻差で割る。Browser 接続中はプレビューへのライブ値が停止するので、Browser 状態の最新フレームを使う。Spout2 単独では Control の最新フレームを使う。Browser 描画 fps は同じクライアントから届いた WebGL2 診断の `scheduledRenderCount` 差を診断受信時刻差で割る。診断間隔のぶん集計の端がずれる。Spout2 は主に `arrivalFps` と通知間隔を見る。入力・描画・パイプ書込・実受信は別々に確認する。試験用の観測や診断取得の負荷を含む。

終了コード 0 はシナリオの完走を示す。全書込と初回受信を照合し、さらに `faults` と各区間の `missing` を確認する。たとえば `stage-ECtRiG` では全書込の印が両端で一致した通知を得たが、単独送信中の追加通知 1 件（poll 22509）で先頭 1145、末尾 1144 を記録した。直前は両端 1144、直後は両端 1145。観測機は両端を別々にコピーし、読取完了を待つ前に共有ロックを解放する。この観測だけでは表示画像の乱れの有無は確定できない。

## 追加確認用の同期コピー受信

隔離版 `native/out/watch-snapshot-isolated.exe` を用意した環境で、次のオプションを明示する。

```powershell
node experiments/player-2d-spout/live-run.mjs --snapshot
```

Browser クライアントは作らず、Browser 出力停止後に同じ自律設定とプレビュー閉鎖条件で Spout2 単独を 60 秒確認する。観測機は共有ロック中にテクスチャ全体を一度だけコピーし、GPU 読取完了を待ってからロックを解放する。両端の判定にはそのコピーを使う。読取負荷が変わるため、性能値を本測定と合算しない。

結果は別の試験ディレクトリの `snapshot-watch.json`、`snapshot-live.json`、`snapshot-metrics-raw.json`、`snapshot-metrics-summary.json`、`snapshot-live-report.json` に保存する。`stage.json` の `hashes.watch` は共通準備時の従来版で、追加確認に実際に使用したファイル名と SHA-256 は `snapshot-watch.json` と生ログの `snapshotWatch` で照合する。
