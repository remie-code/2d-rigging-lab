# Wave 2 C　Unityの制御・動作・透過送信

[計画](../../orchestration/player-stage-phase3-plan.md)・[通信の取り決め](w0-a.md)・[名前と透過の扱い](w0-c.md)・[前段の試験](w1-c.md)・[2D送信の検査](w1-f.md)。

## 実機検証と独立レビュー

**C2は送信用の上下反転を修正し、再レビューで合格。** 実際の受信で静止画の向き・透過・構図、演技中の非表示と再表示、出力停止と再取得を確認した。独立レビューではUnityやGPU、OBSを起動せず、CPU試験を再実行し、実機試験の保存済み証跡を照合した。

### 起動・描画・停止の確認

- [StagePlayer](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StagePlayer.cs) は親からの起動時に閉じる操作を非表示へ切り替える。[StageWindow](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StageWindow.cs) が自分のPIDと窓クラスで対象を限定する。[StageHost](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StageHost.cs) は表示状態と独立に、入力取得、演技更新、手動描画、送信要求の順で進む。初描画後に実際のモデルID・ハッシュ・寸法と送信OFFを通知する。枠変更は送信停止後に限る。
- リポジトリ直下で [制御のCPU試験](../../../../../apps/player-3d/tests/host/) を `./apps/player-3d/tests/host/test.ps1` で再実行し合格。通信・描画・窓・送信をテスト用に差し替え、表示を閉じた後も1.25秒の経過が演技に渡ること、送信開始の競合時に表示が残ること、解放待ち、親切断、モデル欠損を確認した。
- 同試験の `local/host/HostTests.exe` をMonoのC#対話環境から呼び、論理幅1620に対する1080×1281の要求を追加した。`FRAME_FAILED` 後も表示と元の1080×1920を維持した。小数の移動量をJSONで往復し、返答待ちに加えた移動を新しい版で再通知した。送信中の `stop` で解放失敗を注入すると、要求に対応する `OUTPUT_FAILED` だけを返し終了コード1となった。解放完了前の `stopped` はなかった。

### ビルドと静止画

[再生側の手順](../../../../../apps/player-3d/README.md)に沿い、Unity 2022.3.22f1、Windows x64、Mono、Built-in、D3D11、Linear、RTX 4070 SUPER で検証した。`./apps/player-3d/build.ps1` に `-Replay`、`-Isolated` を別々に指定する。`apps/player-3d/local/` 内の各ビルドログ、PEヘッダー、起動登録と `app.info` で成功と製品名の分離を確認。演技比較版だけに比較用の起動処理があり、この2版のうち隔離版だけに送信DLLとライセンスがある。

`python -B apps/player-3d/tests/static.py --isolated` の証跡は同じ `local/` の初回 `static-l06bq4by/` と上下反転修正後の `static-7dl_yf4z/`。Bが演技設定を加えて再出力したモデルで、両回とも正常6件のID・ハッシュ・PNG実寸と読込ログを照合した。Pillowで[Wave 1](w1-c.md)の `static-s2fhigsf/` にある同名画像と比較し、平行投影・通常・幅拡張・解像度変更・移動・拡大の6枚とも全画素のRGBA差がゼロ。異常17件は各原因を記録して拒否し、準備完了の通知も画像もなかった。

### クリーンビルドと通常版

- [再構築試験](../../../../../apps/player-3d/tests/clean-build.ps1) はBの出力JSONの絶対パスを `$model` に指定し、`./apps/player-3d/tests/clean-build.ps1 -Isolated -Model $model` で再現する。`tmp/c3-555da3b6/` の入力116ファイルを元のソースとバイト単位で照合した。同配下の `apps/player-3d/local/` で `build-isolated.log` の成功と `snapshot.log` の読込完了を確認。`snapshot.png` は1080×1280で、修正版の `small.png` とRGBA全画素が一致した。両ファイルのSHA-256は `a2fcd1c90d3d228ecaec848905a3df8f62f5db41eeade3e092ac02004ca40c34`。
- 通常版は `./apps/player-3d/build.ps1` で作成。`apps/player-3d/local/build.log` の終了コードは0。`build/` のStage3D.exeと送信DLLはAMD64で、DLLとライセンスは `native/` のものとバイト単位で一致した。起動登録は StagePlayer.Launch のみ。通常版のアセンブリには制御・演技・送信用コピーがあり、試験記録やリプレイの入口はない。通常版と隔離版で送信名簿と選択のキーが分かれていることもDLL内で確認した。通常版は構成だけを検査し、実際の送受信には隔離版を使った。

3版の `Assembly-CSharp.dll` を照合し、StageHost は通常版と隔離版、StageEvidence は隔離版のみ、StageMotionReplay は演技比較版のみに入っていることを確認した。

### 実機での送受信

リポジトリ直下から `node --experimental-transform-types experiments/player-stage-phase3/stage/w2.mjs --static` と、末尾を `--tracking` に替えた試験を順に実行する。以下の記録は `experiments/player-stage-phase3/` 配下の `stage/local/` と `frame/receiver/local/` の組。前者の `events.jsonl` と `unity.log` を後者の `receiver.json`、受信バイト列、PNGと照合する。

`static-lQHcwx` と `run-39b3fi` で受信時に上下が反転した。NumPyで送信元と比べると1,527,736画素が異なり、行を逆順にするだけで全画素が一致した。[StageRenderer](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StageRenderer.cs) に送信専用の同寸テクスチャーを追加し、プレビューと比較用PNGの向きは保ち、送信時にGPUで上下を一度だけ反転するよう修正。CPU試験を再実行し、追加でテスト用の描画先を調べた。送信開始時に確保し、停止待ちの間は保持して応答を保留、停止確認後と開始競合時に解放した。

修正後の2試験はNode v24.19.0と隔離版で実行。送信DLLのSHA-256は両試験の記録と実ファイルで `e5cdea963f6fd6a2d8b50a038a6c7959e2822abbc2ab20ba57343212aa7ab751`。いずれも起動直後・停止後・終了後の送信名の不在を確認した。[受信側の再検算](../../../../../experiments/player-stage-phase3/frame/receiver/recheck.mjs) を `node experiments/player-stage-phase3/frame/receiver/recheck.mjs run-fPggRh --static` と `node experiments/player-stage-phase3/frame/receiver/recheck.mjs run-k4IBPH` で実行し、両方通過した。

- 静止試験 `static-2Cxw2J` と `run-fPggRh` ではモデル画像5枚を受信。送信元PNGがある4枚、計7,603,200画素をPillowでも独立に照合し、受信RGBAと白・黒背景への合成がいずれも差ゼロ。残る1枚は非表示中に右230・下90へ動かした画像で、同じ構図で送信を再開した画像と一致した。再表示して中央に戻すと初回とも一致した。2回目の登録で実機でも `signExtended=1` と `handleMatch=1` が同時に記録された。
- 1080×1280への変更後、別プロセスが同じ送信名を先に取得すると、Unityは競合を返した。上記5枚とは別に競合の前後でマーカーを2回受信し、同じPIDから異なる色の全画素が届いた。先に取得したプロセスが停止してからUnityが同名を取得できた。
- 演技試験 `tracking-rA2Eu9` と `run-k4IBPH` では録測の4区間969件を再生。校正後の無通信と追跡無効を区別し、それぞれ追跡へ復帰した。実際に窓を閉じて非表示通知を受け、送信中の画像更新と同じPIDでの再表示を確認した。1080×1920で4枚、1080×1280で2枚を受信し、傾いた顔と肩、髪の向きを目視した。描画側が最新値として新たに読んだのは830件。子の受信から描画命令完了までの最大値は26.83 ms。送信先で表示されるまでの遅延や連続受信fpsは未測定。

採用版との全区間の比較は[Dの記録](w2-d.md)を参照。実際のドラッグ・ホイールと設定の復元、同一受信プロセスでの2Dとの交代、親子の強制終了、負荷は後続で確認する。

## モデル情報と入力

共通形式の `schemaVersion` は1を維持し、`motion.version` も1とする。W1のモデルには演技の設定がないので、そのまま再生可能として扱わない。既存モデルを同じ場所に再出力する時だけ `StageFormat.ParseExisting` で旧構造も認める。制作設定の `motion.json`、再出力後の成果物、読込時の検査では同じ型と調整値の検査を使う。Cが描画に使うのは専用Exporterで出力した2ファイル。設定の原本や制作アプリには依存しない。

Stageが子を一つ起動し、ループバックで認証後に描画先を指定する。受信側はEの受信箱へ入力と単調時計の受信時刻を渡し、描画を待たずに応答する。最新の観測と校正を同じ時計で取り出し、Dの演技を1フレームにつき1回進める。観測原値とトークンをログに残さない。

## プレビューとビルドの使い分け

[手順と試験用引数](../../../../../apps/player-3d/README.md)に沿い、リポジトリ直下から `./apps/player-3d/build.ps1` を実行する。通常は `apps/player-3d/local/build/Stage3D.exe`、`-Isolated` では `local/build-isolated/Stage3D.exe`、`-Replay` では `local/build-replay/Stage3D.exe`。前二者のビルド時にはSpout2 SDK 2.007.017の場所を `SPOUT2_ROOT` または `-SpoutRoot` で指定する。演技比較版は送信プラグインを使わない。実際の送信・再取得は隔離版だけで試す。

枠内から左ドラッグで移動し、ポインターを置いた位置を中心にホイールで拡縮する。ウィンドウの大きさを変えても出力の範囲は変わらない。Stageから起動した場合は × でプレビューだけを隠し、親が `preview(visible=true)` を送ると再表示する。設定の保存とControl画面への接続はWave 3で確認する。単独で `-stageModel` を渡して開く静止画プレビューでは、× で終了する。

## 描画と送信

送信部分は [ネイティブのプラグイン](../../../../../apps/player-3d/native/) と [Unity側の送信制御](../../../../../apps/player-3d/Unity/Assets/Stage/Output/) に置く。プレビューとPNGの描画結果を送信専用の同じ寸法のRenderTextureへGPU上で上下反転して渡す。Unityの描画スレッドで外部Spout2 SDK 2.007.017のspoutDXを使用し、ストレートα、DXGI 28で送る。最初に登録する画像は透明黒にし、要求名は登録の前後で実際の名前と照合する。不一致は自分が開いたものを解放して競合として返す。他のStageを掃除せず、既存の送信元選択を保護する。SDK原本は変更しない。[2Dのビルド](../../../../../apps/runtime-player/native/spout2/build.ps1)と同様に翻訳単位の複製でSHA-256を照合し、SetSenderName内部の全送信者の掃除を無効にする。隔離版は専用の名簿と試験名だけを使う。

Unity側の送信制御は `RiggingLab.Stage3D.Output.StageSender`。C#から `Start(name,texture)`、描画後に `Send()`、停止時に `Stop()` を要求し、`Poll()` で状態を受け取る。状態はOff、Starting、Active、Stopping、Failed。Active時のNameが実名。停止と失敗は描画スレッドでの解放を確認してから親へ返す。通常と隔離でDLLの生成先を `local/native/` と `local/native-isolated/` に分け、`StageSpout.dll` とライセンスを各版に同梱する。

## モデル形式と通信の独立レビュー

**C1・C4はループ1で合格。** [Wave 1からの引継ぎ](w1-c.md)と[通信仕様](w0-a.md)に対し、モデル形式、再出力時の旧形式の扱い、Unity側のTCP通信に要修正差分はない。

- [共用UPM](../../../../../packages/stage3d-format/Runtime/StageFormat.Json.cs)の `ParseMotion` と `Parse` は同じ調整値の型と値を検査する。[Exporter](../../../../../packages/stage3d-exporter/Editor/StageOutput.cs) は既存の置換対象だけに `ParseExisting` を使い、公開前の新しい一式と再生側は `Parse` を使う。Bの実出力と[制作設定](../../../../../experiments/player-stage-phase3/motion/profile/motion.json)をCPUでそれぞれ読み、復号した設定が全項目一致した。実出力のコピーからメモリ上で `motion` を除くと、既存確認は同じIDを保ち、再生用の読込は拒否した。明示したnullと版2は既存確認でも拒否した。
- [StageTransportとStageWire](../../../../../apps/player-3d/Unity/Assets/Stage/Transport/) を[Aの送受信](../../../../../apps/runtime-player/src/main/stage/three-d/)と[Eの受信箱](../../../../../apps/player-3d/Unity/Assets/Stage/Input/StageInputInbox.cs)に照合した。IPv4ループバック、起動引数と環境変数、認証、LFを除く64 KiB、方向別の連番と返信先が一致。[StageJson](../../../../../packages/stage3d-format/Runtime/StageJson.cs) でモデルと同じ構文・キー重複検査を行う。受信スレッドが単調時計の時刻と観測を受信箱に渡してからACKを返す。制御は順序を保ち、切断後はキューから取り出せない。不正な通信と不正な観測にはそれぞれ `IPC_INVALID` と `INPUT_INVALID` を返し、エラーにトークンや生の観測を含めない。

### 再現と結果

リポジトリ直下で `./packages/stage3d-format/Tests~/test.ps1` と `./apps/player-3d/tests/transport/test.ps1` を実行した。既定のUnity 2022.3.22f1付属DLLに加え、`-JsonDll` に解決済みNewtonsoft 3.2.1の `Runtime/Newtonsoft.Json.dll` と `Runtime/AOT/Newtonsoft.Json.dll` を指定し、計6回とも正常終了した。

- [モデル試験](../../../../../packages/stage3d-format/Tests~/FormatTests.cs)では正常系と異常系132件、[TCP試験](../../../../../apps/player-3d/tests/transport/TransportTests.cs)では正常系と異常系26件が期待どおり。実際のループバックで日本語の途中で分割した行、複数行の一括受信、描画を進めず100件にACKを返した後の最新1件と校正版、停止応答と親EOFを確認した。受信時の不正な版・順序・型・過大な行・停止後の要求に加え、送信側でもNaN・無限大・上限超過を拒否した。
- AOT版の試験用接続をMonoのC#対話環境から使い、追跡中、追跡無効、送出時点で110 ms経過した古い観測を順に送った。続く古い `sampleSeq` はACK後も観測と校正版を更新しなかった。280 msの無受信で観測は `Disconnected` となり、TCP接続を維持したまま新しい観測で `Tracking` に復帰した。親側を閉じると通信自体の切断を検出した。

この試験では合成の親と実装済みの受信箱を使用した。Unity Editor・GPU・通常のUDP入力は使用していない。`pong` は受信スレッドが返すため、描画の進行は実機で別途確認する。演技計算、実プロセスでの送信解放・終了や負荷は今回の判定範囲外。

## 3D送信プラグインの独立レビュー

**C3のコードとCPU試験は追加修正を含めループ4で合格。** [送信プラグイン](../../../../../apps/player-3d/native/)、[Unity側の制御](../../../../../apps/player-3d/Unity/Assets/Stage/Output/StageSender.cs)、[終了処理](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StageHost.cs)を照合した。実際の送受信は別途判定する。

1. 初回はSDKのデストラクタが登録解除の失敗を無視し、停止成功を返し得た。また、登録後に以前の選択を復元すると利用者が直後に選び直した送信元を上書きし得た。修正後は自身の共有ハンドルと登録解除の成否を調べ、解放失敗を再停止後も保持して再登録を拒否する。最初の1件だけを登録時に選択し、転送後の選択変更を廃止した。
2. 再レビューで、名前の登録と共有情報の作成の間に別プロセスが同名を取り直すと、失敗時の巻き戻しで相手の名前を消し得る点を指摘。SDK複製の `CreateSender` 全体で再入可能な名簿ロックを保持し、共有情報の作成または巻き戻しを終えるまで解放しない修正を確認した。
3. SDK 2.007.017の `SpoutDX.cpp` と `SpoutSenderNames.cpp` をビルドと同じ方法で正規化し、SHA-256が[ビルドスクリプト](../../../../../apps/player-3d/native/build.ps1)の指定値と一致した。複製との差分で全送信元の掃除を抑止し、満杯・重複時の失敗と既存マップの保護を確認した。
4. ループ3後の1080×1920の試行で、`experiments/player-stage-phase3/stage/local/static-ZDlU8m/` の `unity.log` は `handleMatch=0`、`status=-3`、`events.jsonl` は `OUTPUT_FAILED` を記録した。旧ログにハンドル値がなく、この失敗の原因は断定できない。SDKの `SetSenderInfo` は共有ハンドルを32ビットに縮め、`GetSenderInfo` は符号付きの値から復元する。Windows SDKの `basetsd.h` とも照合し、登録・解放ともSDKと同じ `LongToHandle(HandleToLong(original))` を使って照合する修正を確認した。

通常・隔離・CPUの3版で、複製したSDKの差は名簿と選択のキーだけだった。隔離DLLは `RiggingLabPhase2SenderList` と `RiggingLabPhase2Active` だけを使う。再ビルドした `local/build-isolated/` のDLLとライセンスが `local/native-isolated/` とそれぞれ一致した。ループ4の隔離DLLのSHA-256は `715e663672f7bf83c961675589dab44db743a3f9ed85cfe043fa0c3d9bea30e4`。

### CPUでの再現と結果

外部SDKを `SPOUT2_ROOT` に指定し、リポジトリ直下から `./apps/player-3d/native/build.ps1 -CpuTest` と `./apps/player-3d/tests/host/test.ps1` で再現する。レビューでは既存の実行ファイルを再実行した。

- [ネイティブ試験](../../../../../apps/player-3d/native/test.cpp)のバイナリで、名簿と選択のキーがビルド専用のGUID付き2件に限られることを確認。送信名、衝突、満杯、既存マップでの巻き戻し、他の送信元の選択維持、模擬COM参照の解放、正常停止、別スレッドによる名簿ロック期限超過と再停止を検査し、終了コード0。
- 追加試験では `0x000000008000007b` がSDK経由で `0xffffffff8000007b` として戻り、旧比較で不一致になることを再現。修正版で一致と正常解除を確認し、下位ビットの異なる `0x8000007a` とnullは拒否した。
- [ホスト試験](../../../../../apps/player-3d/tests/host/HostTests.cs)も終了コード0。追加でMonoのC#対話環境から試験用送信者をActiveにし、`stop` と `output(false)` の各要求後に解放失敗を注入した。いずれも `OUTPUT_FAILED` だけを返し、ホストの終了コードは1。`stopped` や `outputState(false)` は返さなかった。

### 描画と後続の確認

Unityの送信元テクスチャからD3D11デバイスを取得する構成を採用した。初回は透明黒を転送し、登録前後の実名と、名簿・共有ハンドル・寸法・DXGI 28の一致を確認してからモデルを送る。描画スレッドでGPUの完了を待ってミューテックスを解放し、停止時はネイティブ参照を解放してからOffにする。ネイティブ側はGPU上でコピーし、上下反転や色変換は行わない。

`apps/player-3d/local/` の送信ログを照合した。ループ3の `sender-EmI98G/` は540×960。ループ4の `sender-G57aev/` と `sender-a8342R/` は非表示の1080×1920で、いずれもActive、元のDXGI 27、共有先のDXGI 28、`handleMatch=1` を確認した。後者2回は `signExtended=0` で、符号拡張が必要な値の検証は上記CPU試験による。

ループ4の可視窓試験では `experiments/player-stage-phase3/stage/local/static-lQHcwx/` の名簿・寸法・解放を確認したが、受信画像の検査に失敗した。対応する `frame/receiver/local/run-39b3fi/` の受信RGBAを送信元PNGと独立比較した。1,527,736画素が異なり、上下だけを反転すると全画素一致した。送信用テクスチャの上下変換と修正後の証跡はC2のレビューに引き継いだ。別プロセスでの同時登録や強制終了時の名簿残留と再取得、特に相手がミューテックス保持中に終了した場合の復帰はWave 4で確認する。
