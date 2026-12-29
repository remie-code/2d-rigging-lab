# ゲーム画面から日本語の日記を探す

[Google SigLIP 2 Base 224](https://huggingface.co/google/siglip2-base-patch16-224) の画像側と文章側で別々に特徴量を作る。[配布元の版](https://huggingface.co/google/siglip2-base-patch16-224/tree/75de2d55ec2d0b4efc50b3e9ad70dba96a7b2fa2)を固定。入力は下隅をマスクしたゲームのRGB画像と、過去版の日本語本文。画像側に発言、タイトル、OCR結果や人手で付けた説明を与えない。ゲーム内の文字は画像中に残るため、モデルが文字の形を手掛かりにする可能性はある。

## 再現

試作のルート `apps/soul/experiments/long-term-intuition/` で実行する。Python 3.11 x64、FFmpeg、NVIDIA GPUのあるWindowsで確認。初回だけ外部から公開物を取得する。試作の `tmp/` は Git 対象外。

```powershell
python -m venv tmp/vision/venv
$py = "./tmp/vision/venv/Scripts/python.exe"
& $py -m pip install --only-binary=:all: pip==25.3 jinja2==3.1.6 transformers==4.57.6 pillow==12.1.1 sentencepiece==0.2.1 numpy==2.3.5 protobuf==6.33.5
& $py -m pip install --only-binary=:all: torch==2.8.0+cu128 --index-url https://download.pytorch.org/whl/cu128
./matching/vision/fetch_model.ps1
```

今回、3.46 GBのPyTorch配布物の転送が途中で切れた。再開する場合は上のtorchインストールの代わりに次を使う。公式配布元が示すSHA256を照合してからインストールする。

```powershell
$wheel = "tmp/vision/torch-2.8.0+cu128-cp311-cp311-win_amd64.whl"
curl.exe -C - --fail -L "https://download-r2.pytorch.org/whl/cu128/torch-2.8.0%2Bcu128-cp311-cp311-win_amd64.whl" -o $wheel
if ((Get-FileHash -Algorithm SHA256 $wheel).Hash -ne "34c55443aafd31046a7963b63d30bc3b628ee4a704f826796c865fdfd05bb596") { throw "Wheel hash mismatch" }
& $py -m pip install --only-binary=:all: $wheel
```

ここからは端末内で完結する。モデルファイルと設定をローカルから読み、通信と利用状況の送信を無効化している。Wave 1 の `tmp/stimuli/<clipId>/` と Wave 2 A の `tmp/memory/<clipId>/*-experiences.json` 6版を先に用意する。

```powershell
$py = "./tmp/vision/venv/Scripts/python.exe"
& $py -B matching/vision/embed.py
& $py -B matching/vision/test_embed.py
```

## 何を比べるか

- 10 fpsの再生データのうち各秒の先頭だけ、0〜299秒を選ぶ。元の時刻を検査し、先のフレームや欠落を認めない。704×400画面全体をモデルの指定で224×224に縮小する。1秒未満の変化や小さい物を取りこぼす可能性がある。
- 照合用の `text` を小文字化し、モデル付属のトークナイザーを使う。本文63トークンずつ重なりなしで分割し、終端を付けて残りの枠を右側のパディングで埋め、64枠にする。各断片の単位ベクトルを本文トークン数で重み付けして合算し、再び正規化する。全文が入る一方、文中の分割や、一瞬の描写が長い記録の中で薄まる弱点がある。
- 6版の共通IDは本文が同じ場合だけ計算を共有する。スコアを計算するときは対象版に載るIDだけに絞る。ID・タイトル・日付・他の文章を入力に混ぜない。
- 出力は `tmp/vision/{frames,texts}.json` に `{dim,ids}`、同名の `.f32` にID順の行列。768次元、リトルエンディアンのfloat32、各行L2正規化済み。画像のIDは `clipId:クリップ内の整数ミリ秒`、本文は `experience.id`。内積がコサイン類似度になる。

## 初回の実測

`tmp/vision/metrics.json` に各版のコミットと実測値を保存。RTX 4070 SUPER、PyTorch 2.8.0+cu128、FP16、CPUに返す時点でfloat32。PyTorchのGPUメモリのピークは割当882.8 MiB、予約942 MiB。ドライバーや他プロセスの使用量は含めない。

| 処理 | 範囲 | 経過 |
|---|---|---:|
| 検査と読込 | 重み照合、6版読込とID重複検査 | 1.83秒 |
| モデル準備 | torch等の読み込み、重み、GPUへの転送 | 17.69秒 |
| 日記の事前計算 | 13,196件、645,640トークン、分割対象2,798件、最長529トークン、計18,306断片。最大128件ずつ推論、ベクトル保存まで | 6.05秒 |
| 画像の事前計算 | 3本のデコード、各秒の先頭900枚、最大32枚ずつ推論、保存まで | 8.36秒 |
| 1枚ずつの処理 | 読み込み済みモデルで10秒ごとに各30枚、計90回。RGB配列の縮小・前処理からGPU推論、CPU転送、正規化完了まで | 中央15.65 ms、95パーセンタイル18.35 ms |

1枚ずつの値には画面取得、マスク作成、日記との内積、発言の認識、UI更新を含まない。GPUの利用状況で値は変わる。配布物・仮想環境の準備時間は計測外。ベクトル本体は画像2,764,800バイト、日記40,538,112バイト。

### 画像と日本語の対応の点検

配線を点検するため、下表の3種類の説明文を別途日本語で用意し、各録画の300枚とそれぞれの説明文のコサイン類似度を平均した。この3文は索引にも日記の照合にも入らない。

| 録画 | マス目の盤上に味方を配置する戦略ゲーム | 剣を持つ戦士が巨大な獣と戦う暗い石造りの広間 | トランプの数字と絵札が並ぶブラックジャックの画面 |
|---|---:|---:|---:|
| アークナイツ | 0.1240 | 0.0844 | 0.0657 |
| ELDEN RING | 0.0936 | 0.1193 | 0.0198 |
| エンドフィールド | 0.1210 | 0.0717 | 0.0726 |

戦闘の2本では対応する説明の値が最大だった。エンドフィールドはブラックジャックよりも戦略ゲームの説明が高く、カードの絵柄や局面まで区別できる根拠はない。説明の文面により値は変わり得る。この結果だけでは日本語の日記をどれだけ思い出せるかは分からない。

### 検証

`test_embed.py` は4/4合格。版間で同じIDの本文が変わるケースと版内重複を拒むこと、分割の末尾と重み付け、元画像の時刻、実データの全ID・版・次元・正規化を確認した。`pip check` で依存関係の不整合なし。再取得せず保存済みのモデル7ファイルのハッシュが一致することも確認した。
