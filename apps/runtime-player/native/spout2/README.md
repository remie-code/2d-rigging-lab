# Runtime Player の Spout2 送信ヘルパー

Windows x64、Visual Studio 2022 の C++ ビルドツール、Windows SDK と外部の Spout2 2.007.017 のソースを使う。送受信には同じ Windows セッションと Direct3D 11 の共有テクスチャに対応する同一 GPU が必要。以下はリポジトリ直下で実行する。

## 配布用のビルド

```powershell
$env:SPOUT2_ROOT = 'C:\workspace\remie\code\avator-player\apps\desktop\third_party\spout2'
.\apps\runtime-player\native\spout2\build.ps1
```

`-SpoutRoot` でも SDK を指定できる。SpoutDX と SpoutGL の必要なソースを静的リンクし、SDK の LICENSE を複製する。配布時はビルドの成功を確認し、`native/spout2/out/production/` の **spout2-sender.exe と Spout2-LICENSE.txt の両方** を electron-builder の extraResources で `spout2/` に入れる。実行ファイルは asar の外に置く。開発時はこの production ディレクトリ、配布時は `process.resourcesPath` 以下の `spout2/spout2-sender.exe` を [createSpout2Output](../../src/main/outputs/spout2/spout2-output.ts) の helperPath に渡す。preloadPath は [専用 preload](../../src/preload/spout2-preload.ts) を electron のみ外部依存にしてまとめた単独 CJS を指す。

配布前に通常版を再ビルドする。[配布時の資材検査](../../scripts/check-spout2-resources.mjs)は実行ファイル内のコマンドの使い方、通常版の共有メモリ名とライセンスを照合する。通常版は標準の送信元一覧を使う。受信側では送信名を明示する。

## SDK のビルド時変更

通常版・隔離版とも、[ビルドスクリプト](build.ps1)で Spout2 2.007.017 の 4 ファイルを `out/obj-*/` に複製し、[3D 側](../../../player-3d/native/README.md)と同じ対策を適用する。外部 SDK の原本は変更しない。改行を LF に揃えた SHA-256 と各置換箇所が 1 件であることを確認し、不一致ならビルドを止める。SDK 更新時は送信名の取得・解放と他の送信元への影響を再確認してから照合値を更新する。

- `SpoutDX.cpp` と `SpoutSenderNames.cpp` では、名前設定時と登録失敗時の一括削除を抑止する。登録から共有情報の作成まで名簿をロックし、満杯や挿入失敗時には書き込まない。同名の共有メモリが既にある場合も含め、共有情報の作成に失敗したら自分の登録を戻す。登録時の自動選択は最初の 1 件に限り、解放時の選択変更は自分が選択中だったと読めた場合だけ行う。
- `SpoutSharedMemory.cpp` と `SpoutFrameCount.cpp` では、名簿・共有情報・テクスチャのミューテックスが `WAIT_ABANDONED` を返した場合、取得した所有権を返してその試行を失敗にする。
- ヘルパーは初回の画素転送前に送信名と名簿、共有ハンドル、寸法と DXGI 28 を照合する。SDK による同名の自動改名も失敗扱い。ハンドルは SDK と同じく 32 ビット格納後の符号拡張を考慮する。解放時は名簿ロック中にハンドル・寸法・形式を再照合し、所有を確認できない場合は登録を削除せず失敗を返す。
- 別プロセスが名簿を保持している間に送信元を強制終了すると、名簿だけに登録が残ることがある。共有情報が無くても他の送信元が登録途中の可能性があるため、名簿だけから所有を推測して削除しない。3D の送信開始時から同じ共有情報を保持していた場合に限り、下記の手順で復旧を試す。`inspect` で不在を確認できるまで次の送信を止める。

ビルド時に SDK のライセンスファイル（BSD 2-Clause、Copyright 2020–2024 Lynn Jarvis）と、複製した 4 件の著作権表示（`SpoutFrameCount.cpp` は 2019–2025、ほか 3 件は 2014–2025）、条件、免責事項を `Spout2-LICENSE.txt` に収録する。個別の通知が欠落または不一致の場合はビルドを止める。再配布時は上記の変更を配布記録に残す。

## ホストとの通信

- 引数は `send RiggingLab-Stage-<slotName> WIDTH HEIGHT`。配信枠の出力画素数（各辺 1～4096、積は 8,294,400 以下）を起動時に指定する。標準入力は 1 枚あたり幅 × 高さ × 4 バイト、下の行から上の行へ、行末の余白なし、乗算済み RGBA8。ヘルパーは上下反転し、透明画素の RGB を 0、半透明は各色を 255 倍して α で割り、四捨五入して 255 以下に収める。出力はストレート α の DXGI_FORMAT_R8G8B8A8_UNORM。
- 共有ミューテックスを D3D11_QUERY_EVENT の完了まで保持する。最初の書き込みと送信名の確認後、標準出力に一度だけ改行付き JSON `{"name":"RiggingLab-Stage-main","width":1080,"height":1920}` を返す。受信完了の通知はない。同名競合、SDK の改名、GPU 待機失敗、空入力、フレーム途中の切断等は標準エラーと終了コード 1 で知らせる。正常なフレーム境界で EOF を受けると送信登録とデバイスを解放して終了コード 0 を返す。
- `inspect RiggingLab-Stage-<slotName>` は指定名だけを照会し、送信元一覧と共有情報がともに無いときは `{"state":"absent","name":"RiggingLab-Stage-main"}`、両方があり実テクスチャの記述とも一致するときは `{"state":"present","name":"RiggingLab-Stage-main","width":1080,"height":1920,"dxgiFormat":28}` のように 1 行で返す。不整合や参照失敗は終了コード 1 になる。ホストは送信開始前と子の終了後に不在を、初回送信後に名前・寸法・DXGI 28 を確認する。照会が 5 秒以内に完了しないときも送信権の受け渡しを中止する。

### 3D 送信元の終了をまたぐ照合

1. `inspect-live RiggingLab-Stage-<slotName>` は 3D の送信開始直後に起動する。指定名の共有情報を読み取り専用ハンドルで保持し、実テクスチャと共有ハンドル・寸法・形式を照合する。GPU と SDK の参照を解放してから `inspect` と同じ `present` 1 行を返し、標準入力を待つ。不在や不整合なら失敗する。
2. 通常の送信停止時は標準入力を閉じる。親の急死を含め EOF では名簿に触れず保持を終了する。保持中は送信元が登録を解放していても共有情報が残るため、監視子の終了後に改めて `inspect` を実行する。
3. Stage が **同じ 3D 子のプロセス終了を確認済み** の場合だけ、この監視子に `recover` と改行を送る。名簿ロック中に対象名が無ければ変更しない。ある場合は 1 件だけであることと、初回の共有ハンドルを含む共有情報全体が一致することを照合する。保持を解いた後に Windows が対象の共有メモリの不在（`ERROR_FILE_NOT_FOUND`）を返した場合だけ、その 1 件を除く。ほかの名前の順番とアクティブ選択は変更しない。
4. 受信機の短い参照には最大 3 回、各 2 ms の待機を挟んで同一性を再確認する。参照の残留、権限不足、共有情報の変化、ロック失敗や不正な名簿は削除を拒否する。追加の標準出力は無く、成功時は終了コード 0、失敗時は標準エラーと終了コード 1 を返す。Stage は終了後に別の `inspect` で対象の不在を確認する。

## 隔離試験

通常版は起動しない。専用版は送信元一覧とアクティブ選択の共有メモリ名を [隔離受信機](../../../../experiments/player-2d-spout/native/README.md) と合わせる。前述の変更に加え、Git 管理外の `out/obj-isolated/SpoutSenderNames.cpp` に共有メモリ名の変更を加える。事前に実行ファイル内の通常名の不在と専用名の存在を検査する。送信名は Windows セッション内で共有するため `RiggingLab-Stage-test-<UUID>` を毎回生成する。GPU は共有するので他の計測や配信と重ねない。

送信時刻を測る場合は隔離版の `send` 子だけに環境変数 `STAGE_TEST_2D_FRAME_TIMES` でドライブから始まる絶対パスの接頭辞を渡す。`<接頭辞>.<PID>.sender.csv` を新規作成し、同名の既存ファイルがあれば失敗する。GPU 完了直後、テクスチャのミューテックスを返す前に QPC の生値を記録し、正常な EOF と送信解除の後でまとめて保存する。先頭行は `qpcTicks,qpcFrequency,sequence,dropped`。連番はプロセスごとに 1 から始まる。上限 131,072 件を超えた分と取得失敗の総数を各行の `dropped` に記す。空ファイルや欠測のある実行は速度の判定に使わない。SDK のフレームカウント設定は変更しない。

```powershell
.\apps\runtime-player\native\spout2\build.ps1 -Isolated
.\experiments\player-2d-spout\native\build-watch.ps1 -SpoutRoot $env:SPOUT2_ROOT -Isolated -SyncSender
.\experiments\player-2d-spout\native\build-watch.ps1 -SpoutRoot $env:SPOUT2_ROOT -Isolated
node --test experiments/player-2d-spout/product-check.test.mjs
node experiments/player-2d-spout/product-smoke.mjs
node experiments/player-2d-spout/product-run.mjs
```

- [product-smoke](../../../../experiments/player-2d-spout/product-smoke.mjs) は `out/isolated/spout2-sender-isolated.exe` に 9 × 4 の合成画像を送る。別プロセスで全画素、先頭と末尾のマーカー、同名拒否、通常終了、強制終了、途中 EOF 後の同名再取得を検査する。追加の引数で既存の r2242 標準姿勢の 1080 × 1920 の `stage.rgba` を指定できる。
- [product-run](../../../../experiments/player-2d-spout/product-run.mjs) は [実験の前提](../../../../experiments/player-2d-spout/README.md) と同じ r2242 を読み取る。新規プロファイルの Electron で独立した基準描画を行い、窓を閉じてから製品の送信経路を開始し、停止・再開する。初回と再開後の受信画像を基準描画から求めたストレート α と比較し、白黒背景への合成も全画素で確認する。Player 本体、OBS、入力サーバーは起動しない。
- 結果は `experiments/player-2d-spout/out/product-*/` の report.json と受信 RAW に残る。実モデル試験の verified PNG は受信画素との一致を確認した基準画像から作る。frame が 0 の場合は接続から 100 ms 以上後のスナップショットで、更新頻度や連続性は判定できない。白黒合成は CPU 上で行い、OBS での表示は検証範囲外。
