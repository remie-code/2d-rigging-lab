# 振り子版の Spout2 送信試験

[単独・同時送信の測定結果](RESULTS.md)

Windows x64 の[独立ビルド](../PROBE.md) `local/build-bench/RemieBench.exe` と [2D 側の受信 CLI](../../player-2d-spout/native/README.md) の `watch.exe`、`probe.exe` を同じ GPU で使う。Python 3.11 と Pillow が必要。実行例はリポジトリのルートから。

~~~powershell
python -m unittest discover -s experiments/player-3d-runtime/bench -v
~~~

ここまでは合成データの単体テストのみ。以下は **配信終了後に、ほかの実測や同名送信と重ならない時間に** 実行する。Spout の送信元を追加すると、アクティブな送信元の自動選択に影響する場合がある。専用の送信名は `RiggingLab-Pendulum-Probe`。専用プレイヤーは非表示で本人の記録を実時間再生し、ライブ入力、UDP、通常版の設定、OBS を使わない。

~~~powershell
python experiments/player-3d-runtime/bench/run.py smoke
python experiments/player-3d-runtime/bench/run.py full
~~~

短い動作試験と本計測は別々に実行できる。Git 除外済みの `local/bench/` に毎回固有のフォルダーを作る。画面に表示されたフォルダーに実行条件と負荷サンプル `run.json`、受信ログ `events.jsonl`、Unity ログ、静止画比較 `capture/`、集計 `summary.json` を残す。各起動の `sender.csv` と静止画の `sender.png` は、その隣にある起動 ID ごとのフォルダーに残す。集計のみの再実行は `python experiments/player-3d-runtime/bench/report.py <表示されたフォルダー>`。

## 本計測で比較できるもの

- **送信のみの負荷**　同じ 720×840、目標 60 fps で記録の先頭から、送信 OFF → ON → ON → OFF の順に各 24 秒。いずれも受信 CLI とマーカーなし。開始 3～23 秒に毎秒採取した最初と最後のサンプルの実時間で割る。更新数はその半開区間内の `Graphics.Blit` 直前の行数。CPU は Unity プロセスのカーネル時間とユーザー時間の合計で、論理コア 1 個を 100% とする。メモリはプライベートバイトの最初と最後、ワーキングセットのサンプル最大値。
- **GPU 全体の参考値**　Windows の GPU Engine カウンターが使えない環境のため、System32 の `nvidia-smi.exe` を非表示で 1 つ起動し、GPU 0 の使用率、メモリの読み書き、エンコーダー、使用量を約 1 秒ごとに取得する。最初の 11 秒（短い試験では 3 秒）はプレイヤー起動前。Python が各行を受け取った QPC 時刻で上の計測区間に割り当てる。ほかのアプリの負荷を含み、送信プロセス単独の数値には分解できない。終了時にこの試験が起動した監視用の子プロセスだけを停止する。
- **透過**　専用の固定姿勢を別起動し、[静止画検査](../receiver/README.md) で RGBA 全画素、透明・半透明・不透明の存在、上下、黒・白背景への合成を確認。動いているフレームと OBS の合成結果はこの検査に含まれない。
- **連続受信と復帰**　受信 CLI を起動したまま 192 秒再生する。184 秒で送信を止め、186 秒で再開する。アプリ終了後 1 秒待って、同じ名前で別の番号帯を使うアプリを 7 秒間起動する。`onToNoticeMs` は送信有効化直後から、`firstUpdateToNoticeMs` は有効化後最初の出力更新直前から、`launchToNoticeMs` はプロセス生成呼び出し前から、それぞれ最初の有効なフレーム通知まで。`noticeGapMs` は停止前最後の有効な通知から次の有効な通知までで、停止時間を含む。予定した停止をまたぐ間隔は通常の分位点から除く。

## 観測の限界

フレーム番号の下位ビットから順に RGBA 各チャネルを 0 か 255 にした 8 画素を、画面先頭と末尾に置く。受信 CLI は共有テクスチャの両端を読み、約 3 ms の待機を挟んで繰り返す。変化時だけ通知するため、同じ番号の再送、中央だけの乱れは検出できない。欠番には受信側の取りこぼしや送信停止直前の未反映分も含む。両端の不一致、ゼロ初期値、不正な符号、送信ログに対応しない番号、順序逆転、再出現、名前・寸法の不一致を区別する。

`updateToNoticeMs` は Unity のカメラ描画指示後、縮小・透過補正の `Graphics.Blit` 直前から、受信 CLI が GPU 読み取り後に出力した JSON 1 行を Python が読み終えた直後まで。両端とも同じ Windows の QueryPerformanceCounter を使い、周波数の一致を検査する。GPU 待ち、送信、ポーリング、読み戻し、標準出力、スレッド起床を含む。iPhone からの入力、画面表示や配信までの遅延は測れない。

`readbackIntervals` は受信 CLI 内の読み戻し完了間隔、`noticeIntervals` は Python 側の通知間隔。CLI は起点不明の相対時刻を 0.001 ms 単位で返す。各行の「Python の時刻 − CLI の相対時刻」からその最小値を引き、最速時を超える通知の遅れを `excessNotifyMs` として記録する。一定の通知コストは推定できず、測定値からは差し引かない。分位点には昇順で件数×確率を切り上げた順位を使う。

## 2D と 3D の同時送信

[2D の実験環境](../../player-2d-spout/README.md) と同期送信用 `probe-sync.exe` が必要。単独の計測が終わった後に、独立した試験として実行する。

~~~powershell
python experiments/player-3d-runtime/bench/overlap.py
~~~

3D はマーカーありで 110 秒間送信する。最初の有効なマーカーから約 12 秒後に、同じリポジトリで `node experiments/player-2d-spout/run.mjs soak 60 1080 2 sync 60` を非表示で起動する。監視用の `nvidia-smi.exe` は 1 つだけ。2D の標準出力と標準エラーは `2d.log` に保存し、個別の出力先は `run.json` の `twoD.directory` に残す。再集計は `python experiments/player-3d-runtime/bench/overlap.py --report <3D の出力先>`。

3D の集計窓は、起動時の約 3 秒を除いた 2D 起動前、2D の送信測定区間、同じ区間の約 15～45 秒、2D 終了後。境界は 2D 側の `summary.json` の UTC 時刻を、Node 起動直前と終了検出時の UTC と QPC の対応で線形補間して決める。ミリ秒丸めと時刻補正による誤差を含む。`wallMinusQpcMs` は 2 点間の経過時間の差。2D の準備やローカル描画時間は窓外。3D の有効通知は元の更新時刻で窓に割り当て、番号が使えない異常通知は観測時刻で割り当てる。CPU は各窓内の最初と最後の採取時刻で割るため、窓の両端は最大でおよそ 1 秒ずつ短い。前後で再生される動きが違うため、同時送信だけが変動要因とは限らない。
