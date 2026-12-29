# Stage3D の Spout2 送信

[Wave 2 C の分担](../../../discussion/runtime-player/implementation/reviews/player-stage-phase3/w2-c.md)に沿って [StageSender.cs](../Unity/Assets/Stage/Output/StageSender.cs) から [sender.cpp](sender.cpp) を呼ぶ。Windows x64、D3D11、1プロセスに1送信者。SDK 原本とビルド生成物は Git に含めない。

## ビルドと CPU 試験

Visual Studio 2022 C++ x64、Windows SDK、Spout2 SDK 2.007.017 が必要。環境変数 `SPOUT2_ROOT` または各コマンドの `-SpoutRoot` に、`SpoutDX`、`SpoutGL`、`LICENSE` が並ぶ外部ディレクトリを指定する。リポジトリのルートで実行する。

~~~powershell
.\apps\player-3d\native\build.ps1 -CpuTest
.\apps\player-3d\native\build.ps1 -Isolated
.\apps\player-3d\native\build.ps1
~~~

- CPU 試験は毎回ランダムな名簿名と選択名を埋め込んだ `local/native-cpu/obj/StageCpu.exe` をビルドして実行する。Unity と GPU は使わない。[test.cpp](test.cpp) が送信名、重複、満杯、既存の共有メモリによる登録の巻き戻し、選択維持、COM 参照解放、通常停止、別スレッドの名簿ロックで解放できない時の失敗状態を検査する。試験用の上限はプロセス内で設定する。
- 隔離版は `local/native-isolated/`、通常版は `local/native/` に `StageSpout.dll` と `Spout2-LICENSE.txt` を生成する。この2コマンドは DLL を作るだけで送信しない。製品全体の [build.ps1](../build.ps1) が対応する版をビルドし、DLL を `Stage3D_Data/Plugins/x86_64/`、ライセンスを exe の隣に配置する。
- 隔離版の名簿は `RiggingLabPhase2SenderList`、選択は `RiggingLabPhase2Active`。送信名は `RiggingLab-Stage-test-<UUID>` を毎回生成する。ビルド時にバイナリ内の共有メモリ名の有無を照合する。

## 登録と解放

1. Unity メインスレッドの `Start` で名前を検査し、RenderTexture のネイティブ参照を一度取得する。描画スレッドの初期化イベントでそのテクスチャから D3D11 デバイスを取得する。ホストは停止完了まで RenderTexture を交換・破棄しない。
2. 名簿と同名の共有メモリを確認してから `SetSenderName` の実名を検査する。最初の `SendTexture` では同じ寸法の透明黒だけを送る。登録後に実名・名簿・共有ハンドル・寸法・DXGI 28 を照合する。自動改名や競合は `OUTPUT_CONFLICT` で返す。
3. 描画後の `Send` で RGBA8 のストレート α を GPU 上で UNORM テクスチャへコピーし、同じデバイスで送信する。sRGB のバイト値を保つ。共有先の書き込み完了を D3D11_QUERY_EVENT で確認するまで送信名の再入可能なミューテックスを保持する。初回のモデル転送完了後に `Poll` が Active を返す。
4. `Stop` も描画スレッドに発行する。自身の共有ハンドルと登録解除の成否を確認し、COM 参照を解放してから Off にする。解放を確認できない場合は Failed と `OUTPUT_RELEASE_FAILED` を維持し、このプロセスでの再登録を禁止する。名簿の残留は Stage 側でも照会する。

登録時と解放時のハンドル比較では SDK の `HandleToLong` と `LongToHandle` を適用する。例えば 64 ビットの `0x000000008000007b` は SDK に 32 ビットで記録され、読み出すと `0xffffffff8000007b` になる。CPU 試験でこの往復を実際に行い、下位ビットが異なる値と null の拒否も確認する。隔離ログの `signExtended=1` はこの変換により表現が変わり、変換後の値が一致したことを示す。

## SDK 複製の変更点と検証範囲

[2D 側](../../runtime-player/native/spout2/README.md)と同様、`SpoutDX.cpp` の全送信者を掃除する呼び出しを無効にした。`SpoutSenderNames.cpp`、`SpoutSharedMemory.cpp`、`SpoutFrameCount.cpp` も含めた4ファイルで LF 正規化後の SHA-256 と置換箇所の件数を固定し、各ビルド先の `obj/` にだけ変更版を作る。

- 登録失敗時に他の送信元を掃除しない。満杯と重複挿入を失敗として伝播し、同名の既存マッピングを書き換えない。登録後の情報作成が失敗した場合は自分の登録を戻す。
- `CreateSender` は再入可能な名簿ロックを登録から情報作成・失敗時の巻き戻しまで保持する。途中で別プロセスが同じ名前を取得してしまう隙間を防ぐ。
- 名簿ロック内で最初の1件だけを自動選択する。ほかの送信者がいる場合、選択を読み取れない場合も含めて既存の選択を上書きしない。転送後に選択を戻す操作も行わない。
- 解放時のハンドル照合と登録削除も同じ名簿ロックの下で行う。残り1件でも、解放する名前が選択されていたと確認できた場合だけ選択を変更する。強制終了などで情報マッピングが消えて名簿だけに残った名前は、3D 側で削除せず競合として返す。
- 共有メモリと転送のミューテックスで `WAIT_ABANDONED` を受けた場合、取得した所有権を返してその試行を失敗させる。CPU 試験では所有スレッドの終了を再現し、失敗後に別スレッドから取得できること、名簿だけが残った試験用の名前は所有者が解除した後に再取得できることを確認する。
- 配布用ライセンスには SDK の LICENSE と個別の著作権表示・条件・免責を収録する。

CPU 試験の対象は実 SDK の名簿操作と模擬リソースによる状態遷移。実機の色・上下・透過・速度は別受信機との照合が必要。実際の複数プロセスの同時登録、ロック失敗を伴う切替、強制終了時の名簿残留と再取得は Wave 4 の確認項目。

隔離版の Unity ログで `[Stage3D] Native output` を検索すると、プラグイン読込や設定の成否と転送段階を確認できる。`sourceDXGI` は Unity のリソース形式、`sharedDXGI` と `shared` は Spout の名簿から取得した形式と寸法、`handleMatch` は SDK の共有ハンドルと登録情報が一致したかを表す。これらの登録情報は初回転送が成功した後に取得する。

## 隔離版の送信フレーム計測

子プロセス固有の `STAGE_TEST_FRAME_TIMES` に新しいファイル名の絶対パス接頭辞を指定した場合のみ、隔離版は終了処理で `<接頭辞>.<PID>.sender.csv` を新規作成する。登録用の透明黒を除き、各転送で GPU 完了を確認した直後、共有ミューテックス解放前に Windows の単調時計を読む。描画スレッドではファイルに書き込まない。

`qpcTicks` は完了時刻、`qpcFrequency` は毎秒の tick 数、`sequence` はプロセス内で1から始まる連番、`dropped` は記録できなかった総数。131,072 件まで保持し、超過または時計の取得失敗を検出したらログに記録する。解析時には `dropped` が0以外、CSV 不在、または対象区間の記録不足を測定失敗とする。強制終了では保存できない。描画提出時刻の `.render.csv` と受信側の観測は別に扱う。

## 通常送信中の GPU 完了待ち

登録時の透明黒と最初のモデル画像には従来の起動時の期限が適用される。Active になった後は非共有テクスチャを経て共有先へコピーし、一つの完了クエリで両方の完了を確認する。共有コピー前から確認完了までミューテックスを保持する。遅延中は同じミューテックスを必要とする受信側も待たされる。

W1 試作では非共有コピーの後にも毎回クエリと Flush を発行した。W2 の通常経路ではこの処理を省くため、上流の描画や非共有コピーの遅延も共有ロックを保持したまま待つ場合がある。隔離版の `private` 注入時だけ共有前の確認を追加する。W1 の共有前の取得率を W2 の通常経路には適用できない。

初回のポーリングは16 msを目安に切り上げ、以後は描画イベントごとに1回だけ再確認する。SDK やドライバー呼び出し自体の時間は制限できない。未完了の一件を保持し、その間の入力をキューに入れない。完了確認後は所有スレッドでロックを解放してイベントから戻り、次のイベントでその時点の画像をコピーする。停止時はイベント3で確認を開始し、未完了のときのみイベント4で再確認する。所有者が変わった場合は解放失敗を返し、解放を確認できない状態で再登録しない。発生済みの失敗は停止イベントで取り消さない。

1秒以上の待機で `delayed`、その後の完了・停止時の完了・異常でそれぞれ `recovered`、`stopped`、`failed` を通知する。描画側は遷移・処理段階・総待ち時間・送信枚数を最大16件まで保存し、Unity メインスレッドが `StageTakeWaitEvent` で取り出す。`missed` はバッファー超過時に記録できなかった件数。通常の毎フレームの書き込みは行わない。

### 隔離試験

[比較の手順と判定基準](../tests/gpu-wait.md)に沿い、ネイティブ単体では `-Isolated -WaitBaseline` で従来の待機に計測を加えた版、`-Isolated` で通常送信の待機に計測を加えた版を作る。出力先は同じなので比較時は DLL とライセンスを別々に保存する。どちらも `StageFrameTimes` と同じ並びで `StageGpuWaitTicks` と `StageRenderThreads` を終了時に取得する。通常比較の待ち時間は共有コピー後の Flush が戻ってから完了まで。入力追跡時にはイベント番号1000以上でコピー開始時の入力連番を渡し、`StageSampleSequences` で送信済み画像に対応する連番を確認する。通常ビルドは計測・注入を含まない。

隔離版の子プロセスに限り `STAGE_TEST_GPU_WAIT_MS` で完了を保留する時間、`STAGE_TEST_GPU_WAIT_FRAME` で開始するモデル送信の番号（既定60、通常送信の試験では2以上）、`STAGE_TEST_GPU_WAIT_COUNT` で連続回数（既定1）を指定できる。`STAGE_TEST_GPU_WAIT_PHASE` は `shared`（既定）、隔離試験専用の非共有コピー後の追加確認で遅延させる `private`、指定時間後にデバイス削除のエラーコードを返す `device` を選べる。実際の GetData が成功した場合だけ結果を置き換える。実 GPU 負荷や実デバイスの異常は再現しない。

登録維持は隔離版の名簿を読む `inspectSpout2Sender(helper, name)` で、送信開始後・注入中・復帰後に同一名が `present`、幅1980、高さ1920、DXGI 28 となること、停止完了後は `absent` となることを確認する。照会の実行区間が対象フレームの待機中に収まったかは、送信完了 QPC と待ち時間から確認する。下記のロック試験とは確認対象が異なる。

受信側のロック取得機会を記録するには、リポジトリ直下から Visual Studio の x64 開発者用コマンドプロンプトで次を実行する。送信名は試験専用のものを使い、出力 CSV には未使用のパスを指定する。

~~~bat
if not exist tmp\stage3d-wait mkdir tmp\stage3d-wait
cl /nologo /std:c++17 /EHsc /O2 /MT apps\player-3d\native\probe.cpp /Fo:tmp\stage3d-wait\probe.obj /Fe:tmp\stage3d-wait\probe.exe winmm.lib
tmp\stage3d-wait\probe.exe RiggingLab-Stage-test-00000000-0000-4000-8000-000000000001 tmp\stage3d-wait\probe.csv
~~~

別プロセスで送信名のマッピングを待ち、約2 msごとに待ち時間ゼロで取得を試み、取得時はすぐに解放する。登録消失または起動後60秒で終了する。CSV の `acquired` は取得成功なら1、待機タイムアウトなら0。未取得の連続時間はサンプルによる推定であり、OBS に画像が表示されたかは別途確認が必要。
