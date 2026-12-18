# 3D Spout2 の独立受信試験

[Stage の実行シナリオ](../../stage/session-plan.mjs) から `createReceiver({ name })` を使う。Windows x64、Node 24、同じ Windows セッションと D3D11 GPU での隔離試験用。受信側から Unity・Player・OBS・UDP サーバーを起動しない。送信名は実行ごとに `RiggingLab-Stage-test-` と小文字の UUID v4 を連結する。

## CPU だけで行う検証

リポジトリ直下で実行する。検算には保存済みの受信記録が必要。2行目の `run-XXXXXX` は実際の `receiver.directory` の末尾へ置き換える。

```powershell
node --test experiments/player-stage-phase3/frame/receiver/check.test.mjs
node experiments/player-stage-phase3/frame/receiver/recheck.mjs run-XXXXXX
node experiments/player-stage-phase3/frame/receiver/recheck.mjs run-XXXXXX --static
```

試験は別名・寸法・DXGI・受信カウンター、PNG の上下反転・透明黒・中間α・不透明・白黒合成・古い競合マーカーを合成画素で検査する。検算は保存した RGBA、受信 PNG、白黒 PNG、送信側の PNG がある場合はその複製、マーカーと `receiver.json` の整合を確かめる。元のプロセスが本当に停止したことや実行順の証拠には Stage の操作ログと終了記録も用いる。

通常の検算は残っている画像だけが対象で、一部の収録でも実行できる。3行目の `--static` は Wave 2 の静止試験用。受信記録の順序、送信停止4回、モデル5枚、うち送信側4枚との照合、非表示中の更新と再表示時の再現、同じ PID による異なるマーカー2枚を要求する。ON/OFF の全順序と競合拒否は [Stage の実行側](../../stage/w2.mjs) の `events.jsonl` も確認する。

## バイナリの準備

試験時のバイナリと名簿の隔離条件を再現するため、隔離版ヘルパーの世代ごとに SHA-256 を固定する。受信機は共通で `261a127a32250d93a2a3e880ba9d735120da62a258b766653a74f75906a88710` を照合する。

| 呼出し | ヘルパーの SHA-256 |
|---|---|
| [Wave 2](../../stage/w2.mjs) の `createReceiver({ name })` | `d188e0ad00bb08f508472a304a167b6a45bdfa90ccff025a8bc3ad940670da99` |
| [Wave 3](../w3/README.md) の `createReceiver({ name, generation: "w3" })` | `255b6f41410e3dbbfbd9f35a78c831d85a18df9ffd6b2a8b435d5e0ca2e2c3c7` |
| [Wave 4 の出力4通り](../../stage/w4-dual-output.mjs) の初版 `generation: "w4"` | `9f8b25ad74b22522a34a2b8bf5f06d04397892f8d83c91de649346974dc5ba00` |
| Wave 4 の `inspect-live` 対応版 `generation: "w4b"` | `7091297cdd3be3242d48d7281b419219a05efe074324e60a677ae6b57c1ff3e4` |
| Wave 5 の計測に使う QPC 対応版 `generation: "w4c"` | `c694766252aab1a24a2825777a9f2d275f5e05eb64521b653ce640a2b93b3c3b` |

Wave 2 と Wave 3 の実機手順には各世代の隔離バイナリが必要。別世代のヘルパーでは開始前に止まる。記録の検算には上記の `recheck.mjs` を使い、実行ファイルは不要。実機での再現には当時の隔離バイナリを別の作業環境に揃える。

Wave 4 では初版・更新版それぞれの隔離配布物を再現できるよう、`createReceiver({ name, generation, helperPath })` も使える。指定できるのは `experiments/player-stage-phase3/stage/local/player-XXXXXX/win-unpacked/resources/spout2/spout2-sender.exe` の絶対パスだけで、6文字は英数字、実体パスとの一致も求める。生成時の名前が配布物用でも、上表の該当する世代の SHA-256、専用名簿と専用アクティブ名の存在、通常名の不在を照合する。`helperPath` の省略時は従来どおり隔離ビルドの出力を直接使う。

[W1 の送信ヘルパー](../../../../apps/runtime-player/native/spout2/README.md) と [独立受信機](../../../player-2d-spout/native/README.md) の隔離版を使う。通常版は使わない。W1 と同じ2本があれば再ビルド不要。再構築時は他の隔離試験と時間を分け、外部の Spout2 2.007.017 を `$sdk` に指定して次の手順を踏む。

```powershell
./apps/runtime-player/native/spout2/build.ps1 -SpoutRoot $sdk -Isolated
./experiments/player-2d-spout/native/build-watch.ps1 -SpoutRoot $sdk -Isolated -SyncSender
Get-FileHash -Algorithm SHA256 -LiteralPath apps/runtime-player/native/spout2/out/isolated/spout2-sender-isolated.exe,experiments/player-2d-spout/native/out/probe-sync-isolated.exe | Format-List
```

1. ビルド元と変更差分を確認する。生成した `SpoutSenderNames.cpp` で共有名が `RiggingLabPhase2SenderList` と `RiggingLabPhase2Active` に置換され、helper 側の `SpoutDX.cpp` の `SetSenderName` で一括掃除が無効になっていることを確認する。
2. 再ビルドで SHA-256 が変わったらビルド元を確認し、[receiver.mjs](receiver.mjs) の `helperHashes` と `hashes.probe`、Stage の実行側の照合値を対象世代に合わせる。受信初期化と起動直前にハッシュと両専用名の存在、通常名の不在を再検査する。異なる出所のバイナリや通常名簿を許可しない。
3. CPU 試験を通し、Stage 担当が GPU の専用枠で再試験する。ログの `hashes` に両方の値が残る。

## Stage との実行手順

Stage 担当が GPU 枠のあるときに `node --experimental-transform-types experiments/player-stage-phase3/stage/w2.mjs --static` を実行し、演技試験は `--tracking` に替えて実行する。出力の `isolated.receiver` が検算対象のフォルダー名。

- 実行側が隔離版 Unity を起動し、`receiver.directory` とは別の新規の空フォルダーの絶対パスを静止試験時だけ `STAGE_TEST_CAPTURE_DIR` に渡す。各 ON で保存した `sender-N.png` が送信画像の基準。通常の演技試験ではこの変数を設定しない。
- `await receiver.capture(label, {width, height, referencePng})` は画像ごとに独立受信機を起動し、実名、寸法、DXGI 28 を確認する。PNG の絶対パスを指定した場合、上から下へのストレート RGBA と黒・白背景の合成を全画素比較する。未指定時も透明黒、中間α、不透明の存在を要求する。画像処理は入力送信と競合しないよう別スレッドで行う。
- 1080×1920 の静止画を受信後、プレビューを隠したまま右へ230、下へ90移動し、同一送信中にハッシュが変わることを確認する。停止して同じ構図で再開し、直前と同じ画像を受信する。復帰・中央寄せ後は初回と一致させる。OFF ごとの `await receiver.expectAbsent(label)` は指定名の不在を照会し、400 ms の受信待ちが所定のタイムアウトで終わり、再照会も不在であることを確認する。
- 1620×1920 の枠を1080×1280画素へ設定し、`const occupant = await receiver.occupy({width, height})` でその寸法・同名を先取りする。Unity の競合拒否前後に別のラベルで `await occupant.assertAlive(label)` を呼ぶ。同じ PID から異なる不透明の色を送り、全画素を照合する。必ず `finally` で `await occupant.stop()` し、EOF と終了コード0、不在を確認する。その後 Unity が同じ名前で再取得できることと、送信中の終了で解放されることを確かめる。
- ラベルは英数字始まりで、以降も英数字と `_`、`-` のみ、最大64文字。大文字小文字を区別せず一度だけ使用する。各実行の `local/run-*/` に `receiver.json`、`shot-<label>.rgba`、モデルの受信 PNG・白黒 PNG と指定時の送信 PNG を残す。生成物は Git 対象外。

受信カウンターが0のときは接続から100 ms 以上後の静止画であり、更新は異なる構図や色で判定する。受信機は1回ずつ終了するため連続性や fps は計測しない。Wave 4 では同じ受信プロセスを起動したままにする常駐監視を並行し、2D→3D→2D の同名交代時の再接続、前画像の残り、空白時間を別に測る。
