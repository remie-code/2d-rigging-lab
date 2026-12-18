# Wave 2　隔離版の起動と復元

Windows x64、Node 24、PowerShell 7。リポジトリ直下で実行する。

## Wave 1 の合成試験

```powershell
node --test experiments/player-stage-phase4/verify/runtime/runtime.test.mjs
```

アプリ、ネットワーク、GPU は使用しない。合成設定を `apps/runtime-player/local/Phase4/verify/<UUID>/` に作成する。実行引数、配布台帳の全件照合、複製元の差分検出、接続先の重複、実行中の状態、切替と途中失敗時の終了順を試す。

## Wave 2 の実行条件

- [A の配布準備](../../deploy/README.md)で照合した `deploy/<UUID>/inspection/manifest.json` の SHA-256 と UUID を受け取る。通常候補と EXE・ASAR が同じで、Unity と Spout2 だけを隔離版に差し替えた複製を使う。通常候補、旧版、試用版の各ディレクトリを引数にできない。
- B が検証した `migration/<UUID>/probe/data` の UUID と台帳の SHA-256 を受け取る。台帳は、全ファイルの相対パスを `/` 区切りにして JS の `.sort()` で並べ、各要素を `[相対パス, バイト列の SHA-256]` に置換した配列。空白なしの `JSON.stringify` の UTF-8 バイト列をハッシュする。SHA-256 は小文字の16進表記。通常の登録先の2Dと[正式な3D](../../migration/README.md)を読み込むので試験中は更新しない。
- GPU、入力ポート、送信名を使う別作業、配信、録画と重ねない。OBS、通常・試用 Player、Cockpit、Unity Stage、送信・受信プロセスが稼働中なら進めない。CIM の照会失敗時も停止。別名のプロセスや照会後の変化を網羅できない。実行中に別の作業を始めない。
- 引数の順は配布 UUID、配布台帳 SHA-256、設定 UUID、設定台帳 SHA-256。開始前に A と B の値を照合する。

```powershell
node experiments/player-stage-phase4/verify/runtime/run.mjs --run $deployId $inspectionSha256 $migrationId $probeSha256
```

## 隔離と判定

起動前に全ファイルを列挙してハッシュを照合し、Unity の製品名 `Stage3D-isolated`、両送信側の隔離名簿キーと通常キーの不在を検査する。通常の Unity は起動しない。Unity の `-logFile` は試験スロットの `stage3d.log` を指す。隔離版同士では Windows の HKCU と LocalLow 内の `RiggingLab/Stage3D-isolated` を共有する。通常版の `Stage3D` とは別で、過去の隔離試験と同じ保存先になる。

設定は許可した項目だけを `verify/<新規UUID>/data` にもう一度複製する。二人に共通の `--user-data-dir` と、別々の `--profile=test-<UUID>` 、`--role` を渡す。送信名は本人の試験スロットから導出する。Browser 2件と Control 1件は新しい認証情報と専用ポートを設定し、通常の保存値と既定ポートを除外する。ループバックの空き確認後も競合し得るため、[観測側](../observe/)で実際の接続先を照合した後に接続する。本人は UDP 未接続のまま。保存した入力・2Dマッピング・3D正面合わせの未設定状態を読み、一時既定や校正操作は使わない。

1. チャッピーを起動し、2D の選択と Browser の復元、Spout2 の停止を確認する。専用の Control を明示的に開き、ローカルの試験クライアントで接続する。
2. 隔離受信機で本人の送信前の不在を確認してから本人を起動する。両者の実行パス・ロック所有者、出力状態、選択・保存ID、構図を確認する。本人の Browser は停止し、Spout2 だけが動作する。切替のクリック直前に受信機に印を付け、2D → 3D → 2D の各時点で送信元子プロセスの PID と受信結果、相方の接続と動きを照合する。
3. 本人の終了と送信名の解放を確認し、相方の接続を閉じて終了する。終了コード、ロック解放、子プロセス不在、設定を照合する。窓の位置・サイズと更新時刻は変わり得る。モデル別構図は選択ファイルと画面の両方で照合する。
4. 同じ試験設定、同じ送信名・接続先で二人を再起動し、2D の復元、出力と受信、終了後の保存、配布物と複製元の不変を照合する。

`verify/<UUID>/observation.jsonl` の末尾が `complete` で終了コードが 0 の場合のみ合格。試験設定・画像・ログ・計測生データはローカル専用。失敗時は試験を中止し、通常環境を操作せず、残ったプロセスとロックの有無を確認する。再試験では新しい領域を作る。OBS の実合成、Cockpit 本体、ライブ入力、本人の初回校正、通常版 Unity の実動作は別途確認する。

起動直前と各切替の直前にも CIM で競合を確認する。IPC の状態取得に10秒、表示・保存の待ち合わせ全体に70秒、通常終了の待ち合わせに20秒、Playwright の終了処理に40秒の期限を設ける。競合や期限超過は失敗とする。操作するのは自分で起動したアプリと観測クライアントだけ。専用 Chromium の終了確認は観測側で CDP から取得した PID を照合する。

## Wave 2 の追加録測

主試験の終了と使用資源の解放を確認後、同じ台帳と別の新規複製で[録測試験](../input/)を行う。専用 UDP ポートを使い、本人だけを起動する。

```powershell
node experiments/player-stage-phase4/verify/runtime/run.mjs --replay $deployId $inspectionSha256 $migrationId $probeSha256
```

初回の終了後のみ、本人の有効な入力プロファイルに対応する校正1件を Player の読取器で検査して照合対象に加える。再起動での書き換え、別のプロファイルへの保存、主試験での校正追加は失敗とする。録測で保存された校正は試験複製内だけで使う。
