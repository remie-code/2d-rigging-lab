# 初回の3Dから2Dへの切替と顔入力の独立確認

## 判定

W5試用版で、初回に3Dの正面合わせが成功し、2Dだけが静止し、3Dに戻ると再び動く現象を隔離環境で再現した。保存済みの入力プロファイルがない状態で2Dへ切り替えると、入力を受信し続けても2Dに渡す表情の値が消える。2D表示中に **Input → Input Profile → Use Temporary Defaults** を選ぶと、入力の再接続やモデルの再読込なしで値と映像が変わった。3Dは **Session only** の正面合わせを維持した。

**修正版でも保存済みの入力設定がなければ一時設定の選択が必要。** 修正版で改善したのは、未設定時に繰り返す消去処理と、一時設定を選んだ後のプレビューの反応だった。本人の環境ではアプリを起動せず、顔入力の現象を確認したのは録測の再生と隔離版によるもの。本人の実機で同じ原因だったかは直接確認していない。

## W5の試験との差

- [W5の入力準備](../../../../../experiments/player-stage-phase3/input/w3-playback.mjs)は一時既定値に試験用IDを付け、`profiles.json` に保存して選択する。[2D単体計測](../../../../../experiments/player-stage-phase3/stage/w5-input.mjs)では2Dの表示と出力開始後に接続する。保存台帳 `stage/local/w5-VIhjXh` と `w5-FpMiCb` で、どちらも実際の保存ファイルの先頭IDと `activeProfileId` が一致し、割当18/18、入力2,190件中2,190件受信だった。前者はSpout2のみ、後者はBrowser併用。[W5の切替計測](../../../../../experiments/player-stage-phase3/stage/w5-switch.mjs)では本人の顔入力を接続していない。
- 初回用の[候補生成](../../../../../experiments/player-stage-phase3/stage/w5-candidate.mjs)ではモデル、表示枠、出力などを準備し、入力プロファイルを保存しない。今回の[切替試験](../../../../../experiments/player-stage-phase3/stage/device-switch.mjs)はその状態から3Dで接続・校正し、同一入力を維持して3D→2D→3D→2D→一時設定→3Dの順で確認した。2DはRemie r2242、倍率2.117、移動量（−45.53、966.2）、送信枠1080×1280を用いた。
- 初版の隔離版 `player-m6r7Bi` はASARの記録値が `696e26ce…`。付属の `out/main/main.js` のSHA-256を再計算し `31e28672…` の一致を確認した。同ファイル11645行以降と12887行以降は、[入力プロファイル取得](../../../../../apps/runtime-player/src/main/controllers/tracking/input-profile-bridge-handlers.ts)および[2Dへの反映](../../../../../apps/runtime-player/src/main/models/two-d/mapping/model-mapping-bridge-handlers.ts)の初版の分岐に一致する。明示的に一時設定を選んだ場合と読込失敗時には既定値を使う。ファイル欠落時には選択がなく、2Dが毎回 `liveParameters.clear()` を呼ぶ。割当の成立や描画回数の増加だけでは表情の更新を示せない。
- [3Dの設定選択](../../../../../apps/runtime-player/src/main/controllers/tracking/three-d/three-d-calibration-controller.ts)は保存済みの有効な設定以外を内部ID `null` と扱う。[3Dの正面合わせ](../../../../../apps/runtime-player/src/main/controllers/tracking/three-d/three-d-tracking.ts)は同一IDならリセットしない。未設定から一時設定への移行に適用できる。保存済みIDから一時設定への変更は対象外。

## 独立検算

実行は実機担当。以下の識別子は `experiments/player-stage-phase3/` 配下の `stage/local/<試行>/events.jsonl` と `frame/w4/local/<受信機>/monitor.jsonl` を指す。レビューでは保存された台帳の接続番号・時刻・取得ファイルを突き合わせ、各RGBAの長さ5,529,600バイトとSHA-256、StageのPNGのSHA-256を再計算した。受信機の標本と、明示的に取得した全画素の画像は分けて扱った。

### Spout2のみ、Browser停止

`w5-c6s88g` と `run-GdZ1yf`。専用UDP 63293、送信元61341、受信機PID 39540。3Dの校正完了時は受信55件。その後も同じポートで増え続けた。

| 表示順 | 受信件数 | 2Dのフレーム番号 | 外部受信の接続番号 | 取得したRGBA 3枚の種類数 |
| --- | --- | --- | --- | --- |
| 3D初回 | 108～155 | 対象外 | 1 | 3 |
| 2D初回 | 491～549 | なし | 2 | 1 |
| 3D復帰 | 864～911 | 対象外 | 3 | 3 |
| 2D再選択 | 1,250～1,309 | なし | 4 | 1 |
| 同じ2Dで一時設定 | 1,376～1,435 | 36、65、95 | 4 | 3 |
| 3D復帰 | 1,754～1,802 | 対象外 | 5 | 3 |

2D未設定時は2回とも自動割当18/18で、初回の描画回数は46→125、再選択時は421→496。それでも2Dの値は0件、外部画像6枚はすべて `9335f4d17032…` で、非透明577,167画素を含む同一画像だった。初回2Dの受信機の標本も39件で1種類だった。一時設定後は17個の値のダイジェストが3種類になり、初回の静止画と1画素ずつ比較すると各560,166、494,657、547,485画素でRGBAのいずれかが変化した。3Dの各観測で追跡中、校正有効、revision 1を維持した。

初回の短い観測では一時設定後もローカルのStage画像3枚が静止したままだった。その後3D復帰時にはStageのライブ受信累計が126件になった。外部映像の変化からプレビューの復帰時刻は推定できない。

前面に出して待機を2秒延長した `w5-9bgSNo` と `run-RTugAL` でも、2Dのフレーム番号は157、187、216、外部映像3種類に対し、プレビュー3枚はまだ未設定時の画像でライブ受信0件だった。3Dに戻ると累計247件になった。未設定中に[毎回クリアを通知](../../../../../apps/runtime-player/src/main/live-parameter-bridge-handlers.ts)し、[プレビューが即時再描画](../../../../../apps/runtime-player/src/runtimes/two-d/renderer/static-stage-canvas-renderer.ts)する。処理の滞留は考えられるが、所要時間の内訳までは測っていない。

待機を延ばした `w5-sz2QzU` と `run-7TxkQW`（UDP 60711）では、選択の記録から534ミリ秒後には2Dのフレーム番号が34、3,648ミリ秒後には221だったが、プレビューはどちらもライブ受信0件だった。4,158ミリ秒後に250件を観測した。続いて6,272～7,278ミリ秒後に取得したプレビュー画像3枚がすべて異なり、外部受信も3種類だった。3D復帰時は同じ正面合わせを維持した。プレビュー反映に数秒かかる実例であり、待てば必ずこの時間内に再開するという上限は求めていない。

一時設定を先に選ぶ対照 `w5-9h29S5` と `run-P8he6S`（UDP 59176）では、3Dで正面合わせを済ませ、3Dを表示したまま一時設定を選んだ。2Dの初回選択完了直後にフレーム番号306、プレビューのライブ受信304件を確認した。後続のプレビューと外部受信は各3枚とも異なり、3D復帰後も正面合わせは有効でrevision 1だった。

### 出力を両方停止

`w5-41aJVc` は専用UDP 60207。初回と再度の2Dで受信469～524件、1,170～1,224件の間も表情のフレーム番号は空だった。一時設定後は32、60、86と増加。最初の2枚はプレビューが静止したまま、3枚目でライブ受信86件になりPNGが `23033aad24cf…` から `d5d9d6833fe1…` に変わった。出力を使わない場合にも現象は発生した。

### Browser SourceとSpout2を併用

`w5-DWpDpI` と `run-B7NZX0` は専用UDP 59977、試験用ChromiumでBrowser Sourceに接続。未設定時の2DはBrowserの画像6枚が同じ `33eb23bbe0…`、Spout2も先の静止画と同一だった。一時設定後はBrowserのフレーム番号159、203、250を記録し、BrowserのPNGとSpout2のRGBAがそれぞれ3種類に変わった。3Dへ戻っても正面合わせは有効でrevision 1を保った。

Browser実接続中は[プレビューの停止条件](../../../../../apps/runtime-player/src/main/broadcast-source/local-preview-live-render-suspension.ts)によってローカルへのライブ配信が停止する。このとき[プレビュー用の最新フレーム取得](../../../../../apps/runtime-player/src/main/live-parameter-bridge-handlers.ts)も空を返す。ローカルのライブ受信0件や画像が静止したままでも、外部映像は変化し得る。最後のクライアント切断後の再開猶予はコード上2秒。今回、実OBSでの操作や停止後の再開時間は測っていない。

### 観測範囲と終了

初版の完走6試行で、外部受信のRGBA計81枚、ローカルStageのPNG計48枚、BrowserのPNG計18枚の台帳との一致を確認した。各試行で接続開始は1回、観測した受信件数は逆行せず、終了時に `profiles.json` は作られていなかった。Playerは終了コード0、ロックなし、使用した全監視機は停止、専用送信名は最後に不在だった。準備だけの `w5-EBTMhs`、撮影で中断した `w5-wL5LiW` は完走例に含めない。

再現は[切替試験](../../../../../experiments/player-stage-phase3/stage/device-switch.mjs)で試験用ビルドと新しい `test-*` スロットを使い、[録測再生](../../../../../experiments/player-stage-phase3/stage/device-switch-feed.mjs)で正面用の録測1から動作用の録測2へ移る。宛先はループバックの51000以上の専用ポート。モード `spout` はSpout2のみ、`local` は出力停止、`both` はBrowser併用、`early` は3Dで先に一時設定を選ぶ。実行担当は `--run` を指定した。観測中に撮影方法と待機条件を更新したため、短い待機の初期試行と最終の待機条件は異なる。

## 手順と生成処理

[試用手順](w5-quickstart.md)は保存済みの設定がない場合の一時設定と再起動時の再選択、Session onlyでの3D正面合わせの維持、Browser接続時に受信側で確認することを説明する。[Input画面](../../../../../apps/runtime-player/src/control/input-page.tsx)のボタンと表示名を照合した。初版向け手順と配布前のREADMEのSHA-256は `B132AFF1DF3102B5EFB9702000478723E94DD32DD31EC00BDF22346E9CB6E599` で一致した。

[候補生成](../../../../../experiments/player-stage-phase3/stage/w5-candidate.mjs)では新規の本人用 `--prepare` に限り、元の手順を `README.txt` へ排他的にコピーする。既存のモデル・データ・起動ファイルの保護と、READMEが既にあれば上書きしない条件を確認した。`--check` と試験用の別コピーは更新しない。[試験](../../../../../experiments/player-stage-phase3/stage/w5-candidate.test.mjs)にバイト一致と既存ファイル保護の検査がある。担当から5件合格の報告を受けた。レビューでは生成処理や実機試験を起動していない。

## 重複消去を抑えた版の検証

隔離版 `player-wL4h9S` と初版の `out/main/main.js` を比較した。差分は[2Dの入力反映](../../../../../apps/runtime-player/src/main/models/two-d/mapping/model-mapping-bridge-handlers.ts)で、入力や設定の欠落が続く間の自動消去を初回だけにし、有効な値の発行、モデルの再設定、明示的な消去などでその状態を解除する。未設定で自動的に一時設定を選ぶ変更は含まない。[単体試験](../../../../../apps/runtime-player/src/main/models/two-d/mapping/model-mapping-bridge-handlers.test.ts)は欠落120件、復帰、再度の欠落、同じモデルの再読込などを扱う。

| 観測 | 初版 `w5-sz2QzU` | 修正版 `w5-K4yLdS` |
| --- | --- | --- |
| 2Dで一時設定を選んで最初の観測 | 534ミリ秒後にフレーム34、Stageライブ受信0件 | 583ミリ秒後にフレーム36、Stageライブ受信34件 |
| Stageライブ受信を初めて観測 | 4,158ミリ秒後 | 583ミリ秒後 |
| その後のStageとSpout2 | 各3画像すべて異なる | 各3画像すべて異なる |

修正版は `run-jLoAnw`、UDP 57661。未設定時は2D初回の描画回数が6、再選択で15のまま各3標本で増えず、外部映像は初版と同じ静止画像だった。選択後はフレーム157、187、216で17項目が更新された。表は観測時刻で、実際の最初の描画の瞬間や平均遅延を示すものではない。

修正版の3D中に先に一時設定を選ぶ対照 `w5-mvRJkg` と `run-jKqwPc`（UDP 59929）では、初回2Dの選択完了直後にフレーム314、Stageライブ受信277件だった。出力を両方停止した `w5-WZosI6` では選択から536ミリ秒後の初回観測でフレーム33、Stageライブ受信30件だった。両出力の `w5-B390ns` と `run-kT5RN5` はBrowserのフレーム番号159、198、241を記録した。

修正版の4試行でSpout2のRGBA計45枚、StageのPNG計30枚、BrowserのPNG計18枚のハッシュを照合した。一時設定の適用後に2Dで取得した各3枚について、PNGを復号し、1枚目と3枚目でRGBAのどれかが異なる画素数を独立に数えた。

| 試行 | Stage | Spout2 | Browser |
| --- | ---: | ---: | ---: |
| Spout2のみ | 210,236 | 504,727 | 停止 |
| 3Dで先に一時設定 | 194,691 | 442,930 | 停止 |
| 出力停止 | 138,982 | 停止 | 停止 |
| 両出力 | 0 | 286,986 | 392,468 |

全4試行とも3Dに戻って正面合わせは有効、revision 1、同一ポートで受信継続、設定ファイルの新規保存なし、Playerの終了コード0、ロックなし、専用送信名は不在だった。Browser実接続時のStage停止は初版と同じ条件だった。

## 旧版を残す通常版の配布確認

通常版候補 `candidate-LA9yuG` の `manifest.json`（SHA-256 `ef14d4387da7e61b6e5b5e4e95d1feeb38c981a2a43a02838ffc75da0574df8d`）と配布ファイル206件を独立照合した。初版の通常版との変更は実行ファイルとASAR、同梱JavaScriptの変更は `main/main.js` だけ。隔離版と通常版の実行ファイル `a21a3c9c…`、ASAR `6524fa0a…`、main `33856246…` は一致する。Unityと送信ヘルパーは通常版のものを含み、隔離版による実測をそのまま通常版の実行結果とは扱わない。

配布前に[配置処理](../../../../../experiments/player-stage-phase3/stage/device-update.mjs)、[起動中の判定とショートカット](../../../../../experiments/player-stage-phase3/stage/device-update.ps1)、[保護条件の試験](../../../../../experiments/player-stage-phase3/stage/device-update.test.mjs)を確認した。対象は固定の通常版で、マニフェストのハッシュと実ファイルを照合する。実行中の対象プロセスがPhase3配下にある場合、検査が不確実な場合、専用スロットがない場合やロックが残る場合は進めない。配置先は `versions/device-switch-fix`、新規のリンクとcmdに限定し、既存ファイルに上書きしない。失敗時には一部の新規ファイルが残り得るため、同名があれば次の試行も停止する。配布担当の事前検査では専用スロットあり、ロックなし、Phase3配下の対象プロセスなしだった。

配布担当から合成試験7件合格と配置完了の報告を受けた。配置後の `apps/runtime-player/local/Phase3/versions/device-switch-fix` で、マニフェストのSHAと通常版ファイル206件の全SHAを独立に確認し、候補と一致した。旧版の保護について、配布の前後で以下の値がすべて一致した。ディレクトリ単位の集計は各階層で名前順に走査し、Windows形式の相対名とファイルのSHA-256の組をJSON配列にしたもののSHA-256。設定やモデルの内容は解析していない。

| 既存の対象 | ファイル数 | 配布前後のSHA-256先頭16桁 |
| --- | ---: | --- |
| `data` | 53 | `005a302281e1e5d9` |
| `models` | 6 | `085a634c17c61bb3` |
| `win-unpacked` | 206 | `c3b3a0e1a7b0cd13` |
| `Start-Remie.cmd` | 1 | `ab2ecdbc04f00e71` |
| `Remie Stage.lnk` | 1 | `3b3f03c268667b77` |
| `manifest.json` | 1 | `e8759f9598980620` |

両cmdの実際の参照先と、Windowsのショートカットに保存された起動先・引数・作業ディレクトリを読み取り、次を確認した。

- `Start-Remie-Fix.cmd` → `Remie Stage Fix.lnk` → `versions/device-switch-fix/win-unpacked/Runtime Player.exe`。
- `Start-Remie.cmd` → `Remie Stage.lnk` → `win-unpacked/Runtime Player.exe`。
- 双方の実行ファイルは存在し、作業ディレクトリは同じ `Phase3`。どちらも `--user-data-dir` は同じ `Phase3/data` の絶対パス、`--profile=remie-phase3 --role=trackingHost`。旧版に戻す場合は使用中の版を終了してから旧ランチャーを使う。設定は共有のため、起動後に一方で保存した設定はもう一方からも参照される。

配布担当の配置後検査でも専用スロットあり、ロックなし、Phase3配下の対象プロセスなしだった。併置後に更新された [最終手順](w5-quickstart.md) と `Phase3/README.txt` のSHA-256は `A8B8E4CFDFE1F6E9E88DF8EAADFFB0210818239F8CAA7EF7A7930A83EF303507` で一致した。修正版の起動方法、片方ずつ使う理由、3Dのうちに一時設定を選べること、両版とも選択が必要なことを確認した。

**追加版の配置と旧版・設定・モデルの保持は合格。** 配布した通常版はこの確認では起動していない。実際の起動・追跡・送信の観測対象は隔離版であり、本人のiPhone、UDP 49983、実OBSは使用していない。
