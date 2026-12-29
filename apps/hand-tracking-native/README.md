# 手の観測と推定子

製品のビルドは [W5 の手順](release.md) を使う。以下は開発時の契約・比較試験。 [W4 の再生子](replay.md) は負荷検証専用。

[製品計画](../../discussion/runtime-player/implementation/orchestration/hand-tracking-product-plan.md) で定めた推定子から親への形式を実装する。W1 の契約試験、W2 の逐次推論とカメラ用の推定子を分ける。UDP、録画、配布は含まない。Player 側が子の起動・設定・再接続を管理する。

## 観測の出力

`hand::Encoder` は接続世代ごとに新しく作る。`line()` は [共有例](../../discussion/runtime-player/architecture/hand-observation-v1.json) の構造で version 1 の UTF-8 JSON を返す。本文は 16 KiB 以下で、末尾に LF を一つ付ける。不正な観測は例外になり、連番や時刻を進めない。

- generation と seq は 1 以上、時刻は 0 以上で、いずれも JavaScript の安全な整数範囲。世代をまたぐ観測を拒否する。同一世代で seq は厳密増加、captureUs は非減少。飛び番を許す。captureUs は子の単調時計による撮影時刻、ageUs は撮影から送信までの経過で、単位はともにマイクロ秒。
- width と height は各 1〜16384。左右は本人基準。座標は反転前の元画像左上原点で、右が +x、下が +y のピクセル値。画面外も許す。絶対値は 100 万以下で有限。score は正で有限、100 万以下。欠測点は null。
- arm は肩、肘、手首の 3 点。hand は手首と親指から小指へ各 4 点、計 21 点。手が全欠測なら held は false、lastDetectedUs は null。手が一部でも有効なら実検出では lastDetectedUs が captureUs と等しく、保持では held が true かつ lastDetectedUs が captureUs より古い。
- 保持の対象は hand だけ。腕の単発ジャンプ抑制は現在の腕の観測に対する補正として扱う。次段で実験の hand_present が false の場合は全手点を null にする。保持期限と実際の検出履歴は推定側が管理する。入力停滞や追跡喪失の判定は受信側で行う。

## 比較用入力

`hand::trial::Reader` は比較試行ごとに新規作成。標準入力をバイナリで順次読み、24 バイトの little-endian ヘッダー `<QQII`（seq、撮影時刻 t_us、width、height）直後に RGB24 を幅 × 高さ × 3 バイト受ける。左上から横方向、上の行から下の行へ詰め、パディングは付けない。観測の数値制限に加え、総画素数は 4096 × 2160 以下、seq と t_us はどちらも厳密増加。初回 t_us は 0 でもよい。

1 試行につき `contract-stream.exe` を引数なしで 1 回起動する。各フレーム後に generation 1、ageUs 0、両側全欠測の観測を stdout へ 1 行出して flush する。毎回応答を読んでから次の画像を渡せる。フレーム境界での EOF は正常終了。途中 EOF や不正なヘッダーはそのフレームを出力せず非ゼロ終了。stderr は固定の失敗メッセージだけ。

## W1 のビルドと確認

Visual Studio 2022 Build Tools（x64 C++、Windows SDK）と Python 3.11 の標準ライブラリを使用。製品 worktree 直下で PowerShell から `./apps/hand-tracking-native/verify.ps1` を実行する。W0 で準備した外部フォルダー `C:\workspace\remie\private\hand-tracking\product\A` の所有者と ACL（本人・管理者・SYSTEM のみ）を検査し、直下の w1 に生成物を置く。テスト用のパスは C++ 実行ファイルには埋め込まない。

- `contract-test.exe` は無効な観測、保持と欠測、世代・時刻・順序、RGB 配列、読取り前の総画素数制限を検証し、比較用の観測を出力する。
- `test_stream.py` はその出力と共有例を JSON として照合する。さらに `contract-stream.exe` に合成データを送り、境界 EOF、途中 EOF、寸法・整数の制限、重複と逆転、飛び番を確認する。

## W2 のビルドと比較

W0 の [準備手順](../../experiments/hand-tracking-native/README.md) に従い、外部の検証ディレクトリ A に NuGet の 2 アーカイブを用意する。以下は専用 worktree から実行する。出力先の所有者・ACL、実験版、SDK アーカイブのハッシュを検査する。検証ディレクトリに既存の展開先がある場合は改変されていないことを前提にする。

- `./apps/hand-tracking-native/verify-w2.ps1` は A/w2 で比較子をビルドする。手元の既存 ZIP と ONNX の SHA-256 を [対象の重み](../../discussion/runtime-player/implementation/reviews/hand-tracking-product/w0-d.md) と照合し、ONNX を外部でのみ展開する。取得・同梱・再配布や商用利用の判断は含まない。
- `rtmw-trial.exe <end2end.onnxの絶対パス>` は W1 の比較用ストリームから 1 フレームずつ読み、実際の推論結果を毎回 flush する。時刻は入力どおりで generation 1、比較の再生時計を乱さないため ageUs は 0。欠落させずに全件処理し、試行ごとにプロセスを終了して履歴を破棄する。実験との比較は [D の検証手順](../../experiments/hand-tracking-parity/README.md) を使う。両側の手の有効・保持と共通有効点の距離を比較する。score の値そのものの比較は W0 の公開画像試験で実施。
- `./apps/hand-tracking-native/verify-camera.ps1` は A/w2-camera でカメラ子とテストをビルドし、実機を開かずにテストする。正負ストライドとパディング、色順、検出境界と保持、ジャンプ、更新上限・最新優先・喪失、無指定機器の拒否、親 EOF、出力詰まり時の停止、読み込み停滞、終了しないドライバを模した試験を含む。ドライバ固着試験ではテスト子自身だけを強制終了する。

### 共通の推論

実行時には同じフォルダーにある x64 版 ORT 1.22.0 と DirectML 1.15.4、MSVC ランタイム、指定され照合済みの ONNX を使う。Python や上記の検証ディレクトリの場所には依存しない。DXGI のソフトウェアアダプターを除き、専用メモリが最大の機器を選ぶ。同容量なら列挙順。ORT のメモリ内の配置通知で DirectML への割当を確認する。部分的な CPU 割当を許す。全 CPU、割当不明、初期化失敗は終了する。配置通知の文言は固定版に依存するため、SDK 更新時は W0 の畳み込み配置検証と合わせて再確認する。

RTMW 単独で全画面を余白付き変換し、SimCC を復号する。実験の measure.mark と stable.Track に合わせ、手は全 21 点有効、画面内 16 点以上、スコア中央値 0.70 以上で検出とする。両腕と手を左右別に平滑化し、手首の移動と手指の相対移動を分ける。短い欠測では最後の実検出から 75 ms 以内だけ手を保持する。同じ撮影時刻での欠測には以前の手を再送しない。手が無効でも腕は独立に扱う。

## W3 の機器一覧とカメラ子

W2 と同じ `./apps/hand-tracking-native/verify-camera.ps1` で A/w2-camera にビルドする。実行確認には Python 3.11 と Node.js を使う。Player に渡す実行ファイルは `rtmw-camera.exe`、モデルは A/w2 で検証した外部 ONNX の絶対パス。カメラ子に重みを含めない。

`rtmw-camera.exe --list` は MFEnumDeviceSources の登録情報から機器のシンボリックリンク id と表示名 name を取得し、UTF-8 JSON 配列と LF を stdout に出す（合計 1 MiB 以下）。未接続なら空配列。メディアソースの作成と推論は行わない。機器の識別には表示名や列挙順を使わない。

本人が開始した場合だけ、親が `rtmw-camera.exe --camera <MFの機器シンボリックリンク> <世代> <モデルパス>` を起動する。標準入力・出力ともパイプが必要。Media Foundation で指定された機器だけを開き、1280×720、約 30 fps のネイティブ形式から RGB32 を要求する。非対応・切断・形式変更は終了し、他機器には切り替えない。

非同期受信した最新 1 枚だけを待機させる。推論開始は 33334 µs 以上空け、遅れを連続実行で取り戻さない。captureUs は MF サンプルを受け取った時点の Windows QueryPerformanceCounter を µs に変換した値。親の Node.js の process.hrtime.bigint() / 1000n と原点を共有する。センサーからコールバックまでの時間は含まれない。ageUs はその時刻から出力の組み立て直前までで、親は送信待ちと受信後の遅延を別途 [観測契約](../../discussion/runtime-player/architecture/hand-observation-v1.md) に従って加算する。

### プレビューと終了

プレビューは初期 OFF。親の明示要求で stdin に ASCII の `P` を 1 バイト送り、OFF では `p` を送る。改行は付けない。ON を受けてから撮影した推論済み画像を最大 5 fps で扱う。stdout の観測とは別に stderr のパイプへ `{"preview":"JPEGのBase64","seq":連番}` の形式で 1 行ずつ LF 区切りで出す。上限は 1 行 128 KiB。元の未反転の画角を維持し、320×180 に縮小して WIC でメモリ上に符号化する。親が同じ seq の観測を合わせて表示する。

専用スレッドが画像 1 件だけを処理し、書き込み中は次の画像を捨てる。OFF で新しい画像の受け付けを止め、変換の前後に開始時刻を検査する。すでにパイプへ書き込みを開始した画像は親でも表示状態、撮影時刻、世代・連番を確認して破棄する。プレビューのエラーは通常の観測を止めない。画像のファイル保存・ログ転送は行わない。親は stderr を常に読み捨て可能なパイプとして扱い、診断ログへ転送しない。

標準入力の EOF または `P`・`p` 以外の文字で停止。受信停止時は未処理の映像を捨て、通常終了時は読み取りを Flush してソースを Shutdown する。親の入力監視は推論・取得・出力と別スレッドで動く。初期化 30 秒または開始後の出力停滞 2 秒でタイムアウト。停止時は同期書き込みのキャンセルを試み、1.5 秒で終了しない場合はこの子自身を強制終了する。その場合の正常な機器解放は保証できない。

終了コードは 0 が停止、1 が内部障害、2 が引数・パイプ異常、3 が推定または出力異常、4 が機器異常、5 が停滞、6 が終了待ち超過。推定器や機器を開けない場合の stderr は固定メッセージのみ。親は終了時に旧世代を失効させ、再開には新しい世代とプロセスを用いる。test_bridge.cjs では実際の機器情報の列挙（オープンなし）、Node.js と QPC の時計照合、合成 RGB の ON・OFF・再開と JPEG の寸法・連番を検証する。test_live.py ではプレビューのパイプを読み取らずに通常出力と終了を検証する。実機での形式交渉、映像の向き・色、内部遅延、占有、抜き差し、再接続・解放は本人開始後の確認事項。
