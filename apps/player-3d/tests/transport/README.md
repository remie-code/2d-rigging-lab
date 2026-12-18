# Stage と 3D Runtime の通信試験

リポジトリ直下から PowerShell で `./apps/player-3d/tests/transport/test.ps1` を実行する。Unity 2022.3.22f1 の場所が異なる環境では `-EditorData` に `Editor/Data` を指定する。既定では Editor 同梱の Newtonsoft.Json を使う。`-JsonDll` に解決済み UPM 3.2.1 の `Runtime/Newtonsoft.Json.dll` または `Runtime/AOT/Newtonsoft.Json.dll` を指定して同じ試験ができる。

Editor 付属の Mono で [StageTransport](../../Unity/Assets/Stage/Transport/StageTransport.cs)、[受信処理](../../Unity/Assets/Stage/Input/StageInputInbox.cs)、共用の JSON 構文検査をコンパイルする。生成先は Git 管理外の `apps/player-3d/local/transport/`。試験プロセスで一時的な TCP ループバックの待受を作り、模擬の Stage と接続する。Unity、GPU、送信プラグイン、録測データは使わない。

- 受信側は LF を除いて最大 64 KiB。UTF-8 の途中で分割した行、連結した複数行、上限ちょうどの行で制御と応答の順序を確認する。隔離ビルドでは `RiggingLab-Stage-test-` で始まる送信名だけを許す。
- 描画に渡す制御を保留したまま入力を受理し、観測と校正の組を保存してから ACK を返す。同じ単調時計で到着時刻と描画側の時刻を測る。別の試験では描画を挟まず100件の入力に順に ACK を返し、最後の1件を取得する。
- 通信違反と入力違反では固定のエラーだけを返す。壊れた行やトークン、観測値はログへ出さない。親の切断、停止応答の送信完了、終了処理の再呼び出しも確認する。

実際の Node 親との接続、モデルの読み込み、出力の解放、親プロセス強制終了時の子の終了はビルドした Runtime との結合試験で確認する。
