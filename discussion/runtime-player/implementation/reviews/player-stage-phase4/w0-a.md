# Wave 0 A　通常版の保全と別の場所への復元

**判定　合格（独立レビュー 1 回目、修正 0 回）**。[Wave 0 の通過条件](../../orchestration/player-stage-phase4-plan.md)と[移行時の合意](../../../architecture/stage-phase4-decisions.md)に照らし、タスクバーから開く旧版と通常設定を同じ時点の一式として別の場所に復元できた。通常環境への書き戻し、アプリの起動、OBS の受信確認は行っていない。

## 保全範囲と証拠

Git 除外の `apps/runtime-player/local/Phase4/deploy/` 以下にある次の実行記録を検査した。`git check-ignore` で `apps/runtime-player/.gitignore` の `/local/` が適用され、同配下の追跡ファイルは 0 件だった。

| 保全元 | 退避・復元先の名前 | ファイル | 直下以下のディレクトリ | バイト |
|---|---|---:|---:|---:|
| `apps/runtime-player/dist/win-unpacked` 全体 | `win-unpacked` | 76 | 2 | 409,822,834 |
| `%APPDATA%/@private-2d-rigging-lab/runtime-player` 全体 | `data` | 2,434 | 120 | 156,728,550 |
| `%APPDATA%/obs-studio/basic/scenes` 全体 | `scenes` | 3 | 0 | 318,124 |
| タスクバーの `Runtime Player.lnk` のみ | `pin` | 1 | 0 | 1,722 |
| **各一式** | | **2,514** | **122** | **566,871,230** |

- [起動先の検査](../../../../../experiments/player-stage-phase4/deploy/backup.ps1)でリンクの対象が上記展開先の `Runtime Player.exe`、引数なし、作業ディレクトリが同じ展開先と一致した。Player、Electron、Stage3D、送信プロセス、OBS の対象名は検査時に見つからず、結果は `idle`。
- [旧展開版の記録](../runtime-core-performance/w3-player.md)と、実ファイルから計算した SHA-256 が一致した。EXE は `889e62f45a7d8ad7b5e3dea34287e4a9353c68a944fcf568defd70734c78dc11`、`resources/app.asar` は `55e506743f77033dc234ed674307f0fd52d9c4b2d4b90715713cdc4cdbe82204`。ポータブル版は変更対象外。
- [起動処理](../../../../../apps/runtime-player/src/main/runtime-player-main.ts)は共有・旧形式用の元の保存先とスロット別保存先を使うため、通常設定は両者を含むルートごと保全した。既定の二つのスロット以外に `slot.lock` が 1 件あり、所有 PID の存在確認は `ESRCH`。ロックもそのまま退避・復元した。

## 独立照合と試験

[実装](../../../../../experiments/player-stage-phase4/deploy/backup.mjs)の検証関数を使わず、Node.js 24.19.0 で保全元、`backup`、`restore` の 3 か所をそれぞれ再帰列挙した。相対パスを各階層の名前順に並べ、空ディレクトリを含む種類・パス、全ファイルのサイズと SHA-256 を比較。**全 2,514 組一致**。各組でボリュームとファイル ID の組み合わせが 3 個に分かれ、同じファイルを参照する複製はなかった。ディレクトリを `[相対パス]`、ファイルを `[相対パス, サイズ, SHA-256]` として順に配列化し、区切りを `/` に統一した JSON の SHA-256 も 4 範囲すべてで `summary.json` と一致した。

[合成試験](../../../../../experiments/player-stage-phase4/deploy/backup.test.mjs)は **6/6 合格**。初回はサンドボックス内で junction 作成時に `EPERM` が生じ 5/6。許可を得て一時ディレクトリの合成データで全件を再実行した。

| 試験 | 確認した条件 |
|---|---|
| 1 | 空フォルダー、隠し名、所有者不在のロック、対象リンク限定、再利用拒否、誤ったダイジェストの拒否 |
| 2・3 | 稼働中、状態不明、起動先不一致、生存中または不明なロック所有者を検出して中止 |
| 4・5 | 転送先・元の junction、処理中の設定変化や起動を検出し、完了扱いにしない |
| 6 | 通常側の変化と退避・復元側の破損を区別 |

## 再現と復旧時の扱い

リポジトリ直下で次を実行する。レビュー時は両検査が終了コード 0 で完了した。前者は退避・別復元の二つ、後者は通常環境の起動先・稼働状態と保全元も検査する。

```powershell
$runId = '69635e8c-d29c-4169-bec0-e364ec7793db'
$digest = 'e6e2fcb4740d4fb2abffeff5acacbc5cbe89b233460bf8737d2893be78f356b4'
node experiments/player-stage-phase4/deploy/backup.mjs --check-backup $runId $digest
node experiments/player-stage-phase4/deploy/backup.mjs --verify $runId $digest
node --test experiments/player-stage-phase4/deploy/backup.test.mjs
```

1. 保全処理は未使用の実行 ID に保全元から `backup` を作り、そこから空の別領域 `restore` にコピーする。処理前後の稼働と元の状態、両コピーが一致して初めて `summary.json` を作る。今回のレビューでは既存の証拠を読み、再採取していない。
2. 通常版への適用直前に再度 `--verify` を行う。稼働中なら操作せず、終了後に再確認する。差異があれば内容を確認し、新しい実行 ID で保全と別復元をやり直す。以前の証拠は残す。
3. 復旧時は対象の停止を確認し、`--check-backup` に通った同一 ID の退避一式を使う。変更後の状態も分離して残し、旧配布物と設定を対で戻す。OBS シーンとリンクは変更した範囲のみに限り、他の更新を消さないことを確認する。復旧直後に起動前の照合を行う。

## 裁量と残課題

OBS は変更候補を含むシーン保存先全体を先に保全し、タスクバーは対象リンクに限定した。検証範囲はファイル内容とディレクトリ構成。Windows のアクセス権やタスクバー登録状態の復元、別媒体への災害対策は未検証。稼働検査は各時点の観測であり、排他を保証しない。

Wave 0 A の要修正事項はない。Wave 1 で配布・復旧の具体的な順序、Wave 2 で隔離環境の置き換えと復旧予行、Wave 3 で直前再確認と通常環境への反映を扱う。今の `restore` は内容照合用に保持し、起動試験には別の複製を使う。
