# 2D Runtime Core の品質比較

Node 24.19.0 とインストール済みの Player の Vite で実行した。作業ディレクトリはこの `quality/`。入力は [共通の生成処理](../inputs/generate.mjs) で作る。モデルは Runtime Export のディレクトリを指定する。Player のアプリ起動、ポート接続、設定変更は行わない。ソフトウェア描画はテクスチャ展開だけで約 512 MiB を使うので、性能計測とは別の時間帯に直列で実行する。

## 固定済み基準を使う

各実行で未使用の出力名を指定する。基準と同じモデル・入力ファイルが必要。次の PowerShell 例ではモデルを置いた親ディレクトリを `RIGGING_ROOT` とする。

```powershell
$self = Join-Path $env:RIGGING_ROOT 'second-rigging-6-sol/runtime-export'
$chappy = Join-Path $env:RIGGING_ROOT 'astra-chan/exports/astra-chan-runtime'
node --test compare.test.mjs
node run.mjs compare candidate1-self $self ../inputs/local/w0/self.json w0-base-self
node run.mjs compare candidate1-chappy $chappy ../inputs/local/w0/chappy.json w0-base-chappy
```

`compare` は現在のコードを毎回ビルドし、基準の区間をそのまま評価する。結果は Git 管理外の `local/<出力名>/report.json`、代表画像は同じ場所の `window-*-frame-*.png`。出力先の再利用を拒否する。実行ごとに終了コードを確認する。

- 一致なら終了コード 0 で `mismatches` が空。差があれば 1 で区間先頭・フレーム番号・相違項目を列挙する。
- 条件不一致、欠落、旧出力の破壊は例外で停止する。モデルID・リビジョン、入力と設定のID、入力全体・マニフェスト・モデル・アトラス・テクスチャの SHA-256、区間、評価設定を照合する。実行した Player バンドルの SHA-256 と Git 状態は別途記録する。
- 数値の許容差は設けない。頂点はメッシュごとの頂点数と全座標を実行環境の Float64 バイト列にして SHA-256 を取る。同一環境で比較する。ほかの項目も丸めず、負のゼロと未定義を区別して項目別にハッシュ化する。次状態は全体が対象。オブジェクトのキー順変更も差になる。
- Core の出力順と各 ID・index・描画順、描画シーンのソート済み順と stableIndex を記録する。両方の全頂点・可視性・不透明度を非表示要素まで比較する。マスクは初期スナップショットの関係と毎フレームのシーンの clipping を比較する。各区間の末尾で、初期スナップショット、先頭と中間の描画出力、各々の次状態について同じ項目を再ハッシュし、返却時と一致することを確かめる。
- 最初の区間の先頭・中間・末尾と追加区間の中間を `render-software` で高さ 720 px に描いて PNG の SHA-256 も比較する。固定の modelBounds の外は画像に写らない。GPU や OBS の表示はこの検証に含めない。

## Wave 0 の基準を記録した手順

次の `capture` は初回のみ。HEAD が `4e78939dab6509ab11e4104246ab7171b1980848` で、`packages/` と `apps/runtime-player/src/` に変更がない状態で実行した。候補版では基準を作り直さない。

```powershell
node run.mjs capture w0-base-self $self ../inputs/local/w0/self.json "2600:100,4058:36"
node run.mjs capture w0-base-chappy $chappy ../inputs/local/w0/chappy.json "140:100,466:36"
```

各組は 0 始まりの先頭番号と件数。区間ごとに新規インスタンス、既定のバリアントと物理設定で packageLoad の snapshot を 1 回評価後、同じインスタンスで各入力の frameIndex・deltaTimeMs・parameterValues を先頭からそのまま連続適用する。区間前の入力は再生しない。各モデル最初の 100 件は性能計測の準備 20 件と本計測 80 件に対応する。本人は 2600–2699 と追跡欠測・復帰を含む 4058–4093。チャッピーは 140–239 の笑い始めと 466–501 の笑いが収まる区間。

基準の `report.json` の SHA-256 は次のとおり。別プロセスの `w0-replay-self` と `w0-replay-chappy` で各 136 フレームと初期 2 件、PNG 各 4 枚が一致した。

| 基準 | SHA-256 |
| --- | --- |
| w0-base-self | `277c8e5993464f071a176ec3a17cbb49a543f8155057229019d415ec3f3b5f0c` |
| w0-base-chappy | `9211605a0fe3c85a689b46606350c614db9300dd31498f2d3bb5505a879093c3` |
